import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { assess, parse, survey } from './decision.mjs'
import { loadCards } from './route.mjs'

const cards = loadCards()
const plan = parse(cards)
const evaluate = mm => assess(plan, mm)

test('the baffle changes the base width once and equality fits', () => {
  const baffle = plan.strike.edges.find(e => e.id === 'S1')
  assert.deepEqual([baffle.changedFrom, baffle.mm], [1140, 935])
  assert.equal(evaluate(935).decision, 'FIT')
  assert.deepEqual(evaluate(935).strike.path, ['S1', 'S2'])
  assert.equal(evaluate(935).strike.marginMm, 0)
  assert.equal(evaluate(936).decision, 'HOLD')
})

test('an inbound witness cannot be reversed and the only useful survey is S3', () => {
  const result = evaluate(940)
  assert.deepEqual(result.install.path, ['I1', 'I2'])
  assert.equal(result.install.marginMm, 150)
  assert.equal(result.decision, 'HOLD')
  assert.deepEqual(result.strike.path, ['S3', 'S4'])
  assert.deepEqual(result.strike.survey, [{ id: 'S3', minimumMm: 940 }])
  assert.equal(result.strike.marginMm, null)
})

test('counterfactuals resolve uncertainty without changing the pinned case', () => {
  assert.equal(assess(survey(plan, 'S3', 939), 940).decision, 'BLOCKED')
  assert.equal(assess(survey(plan, 'S3', 940), 940).decision, 'FIT')
  assert.equal(assess(survey(plan, 'S3', 2000), 1081).decision, 'BLOCKED')
  for (const id of ['S1', 'S5', 'I2', 'S99']) assert.throws(() => survey(plan, id, 1000))
  assert.equal(evaluate(940).decision, 'HOLD')
})

test('an unknown door upstream of an undersized opening cannot rescue the route', () => {
  assert.equal(evaluate(1080).decision, 'HOLD')
  const result = evaluate(1081)
  assert.equal(result.install.status, 'FIT')
  assert.equal(result.decision, 'BLOCKED')
  assert.deepEqual(result.strike.cut, [
    { id: 'S1', mm: 935 }, { id: 'S4', mm: 1080 }, { id: 'S5', mm: 'X' }])
  assert.equal(evaluate(1091).install.status, 'BLOCKED')
})

test('a confirmed detour outranks a one-hop shortcut that still needs a survey', () => {
  const other = structuredClone(plan)
  other.strike.edges.unshift({ id: 'S9', from: 'Stage', to: 'Dock', mm: '?' })
  assert.deepEqual(assess(other, 935).strike.path, ['S1', 'S2'])
  assert.deepEqual(assess(other, 936).strike.path, ['S9'])
})

test('one unknown outranks two, and a cycle does not prevent termination', () => {
  const other = structuredClone(plan)
  other.strike.edges.find(e => e.id === 'S1').mm = '?'
  other.strike.edges.find(e => e.id === 'S2').mm = '?'
  assert.deepEqual(assess(other, 940).strike.path, ['S3', 'S4'])
  other.strike.edges.find(e => e.id === 'S2').mm = 'X'
  assert.equal(assess(other, 1081).decision, 'BLOCKED')
})

test('stale, truncated, duplicated or contradictory records stop inference', () => {
  const stale = readFileSync(new URL('./cards/archive.md', import.meta.url), 'utf8')
  assert.throws(() => parse({ ...cards, strike: stale }), /stale/)
  assert.throws(() => parse({ ...cards, change: undefined }), /Missing/)
  assert.throws(() => parse({ ...cards, strike: cards.strike.split('\n').slice(0, -1).join('\n') }), /Manifest/)
  assert.throws(() => parse({ ...cards, strike: cards.strike.replace('S8', 'S7') }), /duplicate/)
  assert.throws(() => parse({ ...cards, change: cards.change.replace('1140', '1141') }), /Conflicting/)
  assert.throws(() => parse({ ...cards, install: cards.install.replace('1190', '') }), /Incomplete/)
  assert.throws(() => parse({ ...cards, change: cards.change + '\n| S1 | 935 | 905 |' }), /Conflicting/)
})

test('no implicit unit conversions, numeric prefixes or rounded widths', () => {
  for (const bad of [0, -1, NaN, '03', '', null, '935mm', 935.1, '10e2', 2 ** 53]) {
    assert.throws(() => evaluate(bad), /positive whole/)
    assert.throws(() => survey(plan, 'S3', bad), /positive whole/)
  }
})

test('an array or object cannot supply a width or settle an outstanding survey', () => {
  const wrapped = { toString() { throw new Error('Unexpected coercion') } }
  for (const bad of [[939], [940], [['940']], new Uint16Array([940]), Object(940), 940n, wrapped]) {
    assert.throws(() => evaluate(bad), /positive whole/)
    assert.throws(() => survey(plan, 'S3', bad), /positive whole/)
  }
  assert.equal(evaluate(940).decision, 'HOLD')
})

test('decimal strings and numeric readings agree at the one-millimetre boundary', () => {
  for (const [mm, expected] of [[939, 'BLOCKED'], [940, 'FIT']]) {
    const fromText = assess(survey(plan, 'S3', String(mm)), '940')
    assert.equal(fromText.decision, expected)
    assert.deepEqual(fromText, assess(survey(plan, 'S3', mm), 940))
  }
  assert.equal(evaluate('940').decision, 'HOLD')
})

// Independent oracle. Enumerate all simple paths in two extreme completions.
// Unknowns all shut is the pessimistic world. All unlimited is the optimistic one.
function possible({ start, end, edges }, width, unknownsOpen) {
  function visit(at, seen) {
    if (at === end) return true
    if (seen.includes(at)) return false
    return edges.some(e => e.from === at &&
      (e.mm === '?' ? unknownsOpen : typeof e.mm === 'number' && e.mm >= width) &&
      visit(e.to, [...seen, at]))
  }
  return visit(start, [])
}

test('all 1,300 integer widths agree with independent path enumeration in both worlds', () => {
  const totals = { FIT: 0, HOLD: 0, BLOCKED: 0 }
  for (let width = 1; width <= 1300; width++) {
    const both = open => Object.values(plan).every(phase => possible(phase, width, open))
    const expected = both(false) ? 'FIT' : both(true) ? 'HOLD' : 'BLOCKED'
    assert.equal(evaluate(width).decision, expected, String(width))
    totals[expected]++
  }
  assert.deepEqual(totals, { FIT: 935, HOLD: 145, BLOCKED: 220 })
})

test('the shipped evidence trace agrees with a fresh source-only decision', () => {
  const recorded = JSON.parse(readFileSync(new URL('./proof/evidence.json', import.meta.url)))
  assert.deepEqual(recorded.result, evaluate(940))
})
