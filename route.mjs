import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assess, parse, roles, survey } from './decision.mjs'

export function loadCards() {
  return Object.fromEntries(Object.keys(roles).map(key => [key,
    readFileSync(new URL('./cards/' + key + '.md', import.meta.url), 'utf8').trim()]))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [width = '940', ...readings] = process.argv.slice(2)
    let plan = parse(loadCards())
    for (const reading of readings) {
      if (!/^[IS]\d+=\d+$/.test(reading)) throw new Error('Usage  node route.mjs 940 [S3=947]')
      plan = survey(plan, ...reading.split('='))
    }
    console.log(JSON.stringify({ scenario: readings.length ? 'hypothetical' : 'R7', ...assess(plan, width) }, null, 2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
