// Pure functions. A route decision is independent of the Knolo integrity check.
export const query = '"Mistral R7 crate clearance"'
export const roles = { brief: 'dispatch brief', install: 'install', strike: 'strike', change: 'change order' }

function requireField(condition, message) {
  if (!condition) throw new Error(message)
}

export function millimetres(value) {
  const mm = typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : value
  requireField(Number.isSafeInteger(mm) && mm > 0,
    'Width must be a positive whole number in millimetres')
  return mm
}

function rows(cards, card, columns) {
  const lines = cards[card]?.trim().split(/\r?\n/)
  requireField(lines?.[0] === '# Mistral R7 crate clearance | ' + roles[card], 'Missing or stale sheet ' + card)
  const first = lines.indexOf('| ' + columns.join(' | ') + ' |')
  requireField(first > 0 && lines[first + 1] === '| ' + columns.map(() => '---').join(' | ') + ' |',
    'Unexpected table in ' + card)
  return lines.slice(first + 2).map(line => {
    const cells = line.split('|').map(s => s.trim())
    requireField(cells.length === columns.length + 2 && !cells[0] && !cells.at(-1)
      && cells.slice(1, -1).every(Boolean), 'Incomplete row in ' + card)
    return cells.slice(1, -1)
  })
}

export function parse(cards) {
  requireField(Object.keys(cards).length === Object.keys(roles).length, 'Expected four release cards')
  const legs = new Map()
  const phases = {}
  const brief = rows(cards, 'brief', ['phase', 'start', 'end', 'required IDs'])
  const nodeName = s => /^[A-Z][a-zA-Z0-9]*$/.test(s)
  for (const [phase, start, end, ids] of brief) {
    requireField(['install', 'strike'].includes(phase) && !Object.hasOwn(phases, phase)
      && nodeName(start) && nodeName(end) && start !== end, 'Invalid phase or endpoints')
    const edges = []
    for (const [id, from, to, raw] of rows(cards, phase, ['id', 'from', 'to', 'mm'])) {
      requireField(/^[IS]\d+$/.test(id) && !legs.has(id) && nodeName(from) && nodeName(to),
        'Invalid or duplicate leg ' + id)
      const mm = raw === '?' || raw === 'X' ? raw : millimetres(raw)
      const edge = { id, from, to, mm }
      edges.push(edge)
      legs.set(id, edge)
    }
    requireField(edges.map(e => e.id).sort().join(' ') === ids.split(/\s+/).sort().join(' '),
      'Manifest mismatch on ' + phase)
    phases[phase] = { start, end, edges }
  }
  requireField(phases.install && phases.strike && phases.install.end === phases.strike.start
    && phases.strike.end === phases.install.start, 'Incomplete round trip')
  const changes = rows(cards, 'change', ['id', 'before mm', 'after mm'])
  requireField(changes.length > 0, 'Missing change order rows')
  for (const [id, before, after] of changes) {
    const edge = legs.get(id)
    requireField(edge && !edge.changedFrom && edge.mm === millimetres(before), 'Conflicting change for ' + id)
    edge.changedFrom = edge.mm
    edge.mm = millimetres(after)
  }
  return phases
}

// A hypothetical measurement may fill a gap, never override a closure or signed width.
export function survey(phases, id, mm) {
  const next = structuredClone(phases)
  const edge = Object.values(next).flatMap(p => p.edges).find(e => e.id === id)
  requireField(edge?.mm === '?', 'Survey needs an unmeasured leg')
  edge.mm = millimetres(mm)
  return next
}

// Lexicographic shortest path. Minimize outstanding measurements, then hops.
// Every edge adds one hop, so revisiting a settled vertex cannot improve it.
function trace({ start, end, edges }, width) {
  const pending = [{ at: start, via: [], missing: [] }]
  const settled = new Set()
  while (pending.length) {
    pending.sort((a, b) => a.missing.length - b.missing.length || a.via.length - b.via.length)
    const { at, via, missing } = pending.shift()
    if (settled.has(at)) continue
    settled.add(at)
    if (at === end) {
      return {
        status: missing.length ? 'HOLD' : 'FIT',
        path: via.map(e => e.id),
        survey: missing.map(id => ({ id, minimumMm: width })),
        marginMm: missing.length ? null : Math.min(...via.map(e => e.mm)) - width
      }
    }
    for (const e of edges) {
      if (e.from !== at || e.mm === 'X' || (e.mm !== '?' && e.mm < width)) continue
      pending.push({ at: e.to, via: [...via, e], missing: e.mm === '?' ? [...missing, e.id] : missing })
    }
  }
  // The reachable cut describes why even arbitrarily wide unsurveyed doors cannot help.
  const cut = edges.filter(e => settled.has(e.from) && !settled.has(e.to))
  return { status: 'BLOCKED', reachable: [...settled], cut: cut.map(({ id, mm }) => ({ id, mm })) }
}

export function assess(phases, value) {
  const width = millimetres(value)
  const install = trace(phases.install, width)
  const strike = trace(phases.strike, width)
  const status = [install.status, strike.status]
  const decision = status.includes('BLOCKED') ? 'BLOCKED' : status.includes('HOLD') ? 'HOLD' : 'FIT'
  return { width, decision, install, strike }
}
