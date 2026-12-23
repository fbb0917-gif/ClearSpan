// Local, one-shot reviewer workflow. The public release is read-only after 'record'.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assess, parse, query, roles } from './decision.mjs'
import { withKnolo } from './mcp.mjs'
import { loadCards } from './route.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const release = join(root, 'proof')
const mode = process.argv[2]
assert.ok(['build', 'verify', 'replay', 'record'].includes(mode), 'Use build, verify, replay or record')
const cwd = mkdtempSync(join(root, '.scratch-'))
const options = {
  cwd, env: { HOME: cwd, USERPROFILE: cwd, ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }) },
  windowsHide: true
}
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const write = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
const local = name => join(cwd, name)
const published = name => join(release, name)
const image = local('files.v5')
const mount = local('mount.json')
const fresh = local('fresh.json')

function run(pkg, ...args) {
  const tool = pkg === 'cli' ? 'knolo.mjs' : 'knolo-box.mjs'
  const bin = join(root, 'node_modules', '@knolo', pkg, 'bin', tool)
  const out = execFileSync(process.execPath, [bin, ...args], { ...options, encoding: 'utf8', timeout: 30000 })
  return JSON.parse(out)
}

function build() {
  mkdirSync(local('cards'))
  // Never point the indexer at the checkout, a profile or an arbitrary directory.
  for (const name of [...Object.keys(roles), 'archive']) {
    const path = join('cards', name + '.md')
    assert.ok(lstatSync(join(root, path)).isFile())
    const text = readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n')
    writeFileSync(local(path), text, { flag: 'wx' })
  }
  const config = local('box.json')
  write(config, {
    output: local('out'), grokHome: cwd, agentId: 'box', agents: ['box'],
    scopes: { files: { roots: [local('cards')] }, skills: { roots: [] },
      memory: { roots: [] }, transcripts: { roots: [] } }
  })
  run('box', 'build', '--config', config)
  const report = run('box', 'export', '--config', config, '--scope', 'files',
    '--out', local('share'), '--license', 'Apache-2.0')
  assert.equal(report.ok, true)
  assert.deepEqual(report.findings, [])
  assert.deepEqual(report.overrides, [])
  assert.equal(report.images.length, 1)
  const [{ scope, sha256, stateRoot, chunks }] = report.images
  assert.equal(scope, 'files')
  assert.equal(chunks, 5)
  copyFileSync(local('share/files.v5'), image)
  return { pin: { sha256, stateRoot }, policy: read(local('out/policy.json')) }
}

function verify(bundle, pin) {
  const args = [bundle, '--pack', image]
  const checked = run('cli', 'receipt', 'verify', ...args)
  const cited = run('cli', 'receipt', 'cite', ...args)
  assert.equal(checked.ok, true)
  assert.equal(checked.integrity, 'record-and-replay')
  assert.equal(checked.decision, 'allow')
  assert.equal(checked.redactedCaller, true)
  assert.equal(checked.byteSha256, pin.sha256)
  assert.equal(checked.stateRoot, pin.stateRoot)
  assert.deepEqual(cited.pack, { byteSha256: pin.sha256, stateRoot: pin.stateRoot })
  const { receipt } = read(bundle)
  assert.equal(receipt.query, query)
  assert.equal(receipt.hitCount, 4)
  assert.equal(receipt.receiptId, checked.receiptId)
  assert.deepEqual(receipt.queryResult.hits.map(h => h.objectId), receipt.returned.map(h => h.objectId))
  return { checked, cited, receipt }
}

async function retrieve({ pin, policy }) {
  write(local('policy.json'), policy)
  mkdirSync(local('audit'))
  write(mount, {
    agentId: 'box', auditDir: local('audit'), maxHits: 8,
    mounts: [{ id: 'files', path: image, ...pin, policyPath: local('policy.json'),
      agents: ['box'], principal: 'box:reader' }]
  })
  return withKnolo(options, async call => {
    const { hits } = await call('knolo_search', { query, imageIds: ['files'], limit: 8 })
    assert.equal(hits.length, 4, 'Expected all four current cards')
    const evidence = {}
    const cards = {}
    // Search excerpts can end before the last row. Fetch every complete object.
    for (const { imageId, objectId, stateRoot, receiptId } of hits) {
      assert.equal(imageId, 'files')
      assert.equal(stateRoot, pin.stateRoot)
      assert.equal(receiptId, hits[0].receiptId)
      const obj = await call('knolo_get', { imageId, objectId, stateRoot })
      assert.equal(obj.stateRoot, stateRoot)
      assert.equal(obj.objectId, objectId)
      const match = /^source: cards\/([a-z]+)\.md\nlocator: ([^\n]+)\n\n([\s\S]+)$/.exec(obj.content)
      assert.ok(match && Object.hasOwn(roles, match[1]), 'Unrecognized release card')
      const [, role, lines, body] = match
      assert.ok(!Object.hasOwn(cards, role), 'Duplicate role ' + role)
      cards[role] = body
      evidence[role] = { objectId, lines }
    }
    assert.deepEqual(cards, loadCards(), 'Source cards differ from retrieved bodies')
    const result = assess(parse(cards), 940)
    assert.equal(result.decision, 'HOLD')
    return { evidence, result, hits }
  })
}

async function execute() {
  const recording = mode === 'record'
  const rebuilding = recording || mode === 'build'
  if (!rebuilding) copyFileSync(published('files.v5'), image)
  const config = rebuilding ? build() : {
    pin: read(published('pin.json')), policy: read(published('receipt.json')).policy
  }
  const { pin } = config
  if (!recording) {
    assert.deepEqual(pin, read(published('pin.json')))
    if (rebuilding) assert.ok(readFileSync(image).equals(readFileSync(published('files.v5'))))
    const { checked, cited, receipt } = verify(published('receipt.json'), pin)
    assert.deepEqual(checked, read(published('verify.json')))
    assert.deepEqual(cited, read(published('cite.json')))
    const savedIds = Object.values(read(published('evidence.json')).evidence).map(e => e.objectId)
    assert.deepEqual(receipt.returned.map(h => h.objectId), savedIds)
    console.log(JSON.stringify({ checked, cited }, null, 2))
    if (mode === 'verify') return
  }
  const { evidence, result, hits } = await retrieve(config)
  run('cli', 'receipt', 'export', hits[0].receiptId, '--config', mount, '--out', fresh, '--redact')
  const { checked, cited, receipt } = verify(fresh, pin)
  assert.deepEqual(receipt.returned.map(h => h.objectId), hits.map(h => h.objectId))
  const trace = { query, evidence, result }
  if (recording) {
    mkdirSync(release)
    copyFileSync(image, published('files.v5'))
    copyFileSync(fresh, published('receipt.json'))
    write(published('pin.json'), pin)
    write(published('verify.json'), checked)
    write(published('cite.json'), cited)
    write(published('evidence.json'), trace)
  } else {
    assert.deepEqual(trace, read(published('evidence.json')))
  }
  console.log(JSON.stringify({ mode, cards: hits.length, integrity: checked.integrity, result }, null, 2))
}

try {
  await execute()
} finally {
  if (dirname(cwd) === root && basename(cwd).startsWith('.scratch-'))
    rmSync(cwd, { recursive: true, force: true, maxRetries: 4 })
}
