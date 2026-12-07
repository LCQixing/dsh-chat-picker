/**
 * Run every test suite in `test/`.
 *
 *   node scripts/run-tests.mjs
 *
 * Each suite exits non-zero on its own failure; this runner collects the
 * results and prints one summary. No dependencies, no test framework.
 */

import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const testDir = path.join(root, 'test')
const suites = readdirSync(testDir).filter((name) => name.endsWith('.test.cjs')).sort()

let failed = 0
let assertions = 0
for (const suite of suites) {
  const result = spawnSync(process.execPath, [path.join(testDir, suite)], {
    cwd: root,
    encoding: 'utf8',
    env: process.env,
  })
  const out = `${result.stdout ?? ''}${result.stderr ?? ''}`
  const ok = (out.match(/^ok /gm) ?? []).length
  assertions += ok
  const verdict = /ALL .* PASSED/.test(out)
    ? 'passed'
    : 'FAILED'
  if (result.status !== 0 || verdict === 'FAILED') failed += 1
  console.log(`${verdict === 'passed' ? 'ok  ' : 'FAIL'} ${suite} (${ok} checks)`)
  if (verdict === 'FAILED') console.log(out.trim())
}

console.log('')
console.log(`${suites.length - failed}/${suites.length} suites, ${assertions} checks`)
process.exit(failed === 0 ? 0 : 1)
