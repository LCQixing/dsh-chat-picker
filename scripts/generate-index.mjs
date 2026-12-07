/**
 * Generate and validate the plugin market index for this repository.
 *
 * The index format is strict (see `@deepseek-ai/dsh-plugin-market-index`) and
 * its git source needs a full 40-character commit, so hand-editing it on every
 * release is exactly the kind of chore that produces a broken index. This
 * script derives what it can from the repository and hands the result to the
 * official validator.
 *
 *   node scripts/generate-index.mjs            # write index.json
 *   node scripts/generate-index.mjs --check    # fail when index.json is stale
 *
 * The DSH install used for validation comes from DSH_INSTALL_DIR or --dsh.
 * Without one the document is still written and a warning is printed.
 *
 * A packaged DSH keeps its packages inside app.asar, which only Electron's
 * patched Node can read. Run this with DSH's own Node to get the official
 * validation; any other Node writes the same document and says it skipped it:
 *
 *   ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/generate-index.mjs
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildIndex } from './index-document.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const checkOnly = args.includes('--check')
const dshFlag = args.indexOf('--dsh')
const dshDir = dshFlag >= 0 ? args[dshFlag + 1] : process.env.DSH_INSTALL_DIR

const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const localeEn = JSON.parse(readFileSync(path.join(root, 'locale', 'en.json'), 'utf8'))
const localeZh = JSON.parse(readFileSync(path.join(root, 'locale', 'zh.json'), 'utf8'))

/**
 * Locate the git executable.
 *
 * A shell started before Git was installed does not have it on PATH yet, which
 * would otherwise fail the release step with an opaque ENOENT. Fall back to the
 * usual install locations before giving up.
 * @returns {string}
 */
function resolveGit() {
  const candidates = process.platform === 'win32'
    ? [
      path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'cmd', 'git.exe'),
      path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Git', 'cmd', 'git.exe'),
      path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Git', 'cmd', 'git.exe'),
    ]
    : ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git']
  // Prefer an absolute path: it works even when PATH is stale. Anything else
  // is found by the spawn itself.
  for (const candidate of candidates) {
    if (candidate !== '' && existsSync(candidate)) return candidate
  }
  return 'git'
}

const GIT = resolveGit()

/** Run one git command, or return null when git cannot answer. */
function git(...argv) {
  try {
    return execFileSync(GIT, argv, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return null
  }
}

/** The HTTPS form of the origin remote, without credentials or a `.git` suffix. */
function repositoryUrl() {
  const remote = git('remote', 'get-url', 'origin')
  if (remote === null || remote === '') return null
  const ssh = /^git@([^:]+):(.+?)(?:\.git)?$/.exec(remote)
  if (ssh !== null) return `https://${ssh[1]}/${ssh[2]}`
  const https = /^(https?):\/\/(.+)$/.exec(remote)
  if (https !== null) return `https://${https[2].replace(/\.git$/, '')}`
  return null
}

const commit = git('rev-parse', 'HEAD')
const repository = repositoryUrl()
const indexPath = path.join(root, 'index.json')

if (commit === null || !/^[0-9a-f]{40}$/.test(commit)) {
  console.error(`generate-index: could not read a 40-character commit with "${GIT}" — commit the release first`)
  process.exit(1)
}
if (repository === null) {
  console.error('generate-index: no origin remote — the index needs a canonical https repository URL')
  process.exit(1)
}

const document = buildIndex({
  manifest,
  localeEn,
  localeZh,
  repository,
  commit,
  now: Date.now(),
})
const rendered = `${JSON.stringify(document, null, 2)}\n`

/** Validate with the official parser when a DSH install is reachable. */
async function validate(text) {
  if (typeof dshDir !== 'string' || dshDir === '') {
    console.warn('generate-index: DSH_INSTALL_DIR is unset — skipping official validation')
    return false
  }
  const candidates = [
    path.join(path.dirname(dshDir), 'dsh-plugin-market-index', 'lib', 'index.js'),
    path.join(dshDir, 'node_modules', '@deepseek-ai', 'dsh-plugin-market-index', 'lib', 'index.js'),
  ]
  const found = candidates.find((candidate) => existsSync(candidate))
  if (found === undefined) {
    console.warn('generate-index: dsh-plugin-market-index not found — skipping official validation')
    return false
  }
  const module = await import(pathToFileURL(found).href)
  const parse = module.parseMarketIndex ?? module.default?.parseMarketIndex
  if (typeof parse !== 'function') {
    console.warn('generate-index: validator exports no parseMarketIndex — skipping official validation')
    return false
  }
  parse(JSON.parse(text), `git+${repository}`)
  return true
}

const validated = await validate(rendered)

if (checkOnly) {
  const current = existsSync(indexPath) ? readFileSync(indexPath, 'utf8') : ''
  if (current !== rendered) {
    console.error('generate-index: index.json is stale — run `node scripts/generate-index.mjs`')
    process.exit(1)
  }
  console.log(`generate-index: index.json is current${validated ? ' and valid' : ''}`)
  process.exit(0)
}

writeFileSync(indexPath, rendered)
console.log(
  `generate-index: wrote index.json (${manifest.name}@${manifest.version} @ ${commit.slice(0, 12)})`
  + `${validated ? ' — validated' : ''}`,
)
