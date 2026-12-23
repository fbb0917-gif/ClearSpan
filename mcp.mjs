// One serial JSON-RPC client for the local Knolo stdio server.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const server = fileURLToPath(new URL('./node_modules/@knolo/mcp/bin/knolo-mcp.mjs', import.meta.url))

export async function withKnolo(options, work) {
  const child = spawn(process.execPath, [server, '--config', join(options.cwd, 'mount.json')], {
    ...options, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true
  })
  const replies = createInterface({ input: child.stdout, crlfDelay: Infinity })
  const stream = replies[Symbol.asyncIterator]()
  let nextId = 0
  const send = data => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\n')
  const timeout = setTimeout(() => child.kill(), 30000)
  let ioError
  child.on('error', err => { ioError = err })
  child.stdin.on('error', err => { ioError = err })
  async function request(method, params) {
    const id = ++nextId
    send({ id, method, params })
    while (true) {
      const { value, done } = await stream.next()
      if (done) throw ioError || new Error('Knolo stopped while awaiting ' + method)
      const response = JSON.parse(value)
      if (response.id === undefined) continue
      if (response.id !== id) throw new Error('Unexpected response identifier')
      if (response.error) throw new Error(response.error.message)
      return response.result
    }
  }
  try {
    await request('initialize', {
      protocolVersion: '2025-06-18', capabilities: {},
      clientInfo: { name: 'clearspan-review', version: '1.0.0' }
    })
    send({ method: 'notifications/initialized' })
    return await work(async (name, args) => {
      const res = await request('tools/call', { name, arguments: args })
      if (res.isError || !res.structuredContent) throw new Error(JSON.stringify(res.content))
      return res.structuredContent
    })
  } finally {
    clearTimeout(timeout)
    replies.close()
    child.stdin.end()
    child.kill()
  }
}
