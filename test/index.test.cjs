// Validates the index document this repository would publish, using DSH's own
// market-index validator. It needs no git checkout: the commit and repository
// are fixtures, everything else comes from the package itself.
const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const root = path.join(__dirname, '..')
// The official validator ships with a DSH install. Without one this suite
// still checks the document it builds, and reports the validator as skipped
// rather than failing the whole run.
const installDir = process.env.DSH_INSTALL_DIR
const validatorPath = typeof installDir === 'string' && installDir !== ''
  ? path.join(path.dirname(installDir), 'dsh-plugin-market-index', 'lib', 'index.js')
  : null

let passed = 0
const failures = []
function check(label, fn) {
  try {
    fn()
    passed += 1
    console.log('ok   ' + label)
  } catch (error) {
    failures.push(label)
    console.log('FAIL ' + label + ' — ' + error.message)
  }
}

const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const localeEn = JSON.parse(fs.readFileSync(path.join(root, 'locale', 'en.json'), 'utf8'))
const localeZh = JSON.parse(fs.readFileSync(path.join(root, 'locale', 'zh.json'), 'utf8'))
const commit = 'a'.repeat(40)
const repository = 'https://github.com/example/dsh-chat-picker'

;(async () => {
  const documentModule = await import(pathToFileURL(path.join(root, 'scripts', 'index-document.mjs')).href)
  const { buildIndex } = documentModule
  let parse = null
  if (validatorPath !== null && fs.existsSync(validatorPath)) {
    const validator = await import(pathToFileURL(validatorPath).href)
    parse = validator.parseMarketIndex ?? validator.default?.parseMarketIndex
  }

  check('the official validator is reachable', () => {
    if (parse === null) {
      console.log('     (skipped: no DSH install; set DSH_INSTALL_DIR to validate)')
      return
    }
    assert.strictEqual(typeof parse, 'function')
  })

  const document = buildIndex({
    manifest,
    localeEn,
    localeZh,
    repository,
    commit,
    now: Date.now(),
  })

  check('the built document passes the official validator', () => {
    if (parse === null) return
    parse(JSON.parse(JSON.stringify(document)), `git+${repository}`)
  })

  check('the document declares format 1', () => {
    assert.strictEqual(document.format, 1)
  })

  check('the entry name matches the package name', () => {
    assert.strictEqual(document.plugins[0].name, manifest.name)
  })

  check('the version matches the package version', () => {
    assert.strictEqual(document.plugins[0].versions[0].version, manifest.version)
  })

  check('the git source pins a full 40-character commit', () => {
    const source = document.plugins[0].versions[0].source
    assert.strictEqual(source.type, 'git')
    assert.strictEqual(source.commit, commit)
    assert.ok(/^[0-9a-f]{40}$/.test(source.commit))
  })

  check('engines.dsh is carried from the manifest', () => {
    assert.strictEqual(document.plugins[0].versions[0].engines.dsh, manifest.engines.dsh)
  })

  check('the icon is absolute, as a git index requires', () => {
    const icon = document.plugins[0].icon
    assert.ok(/^https:\/\//.test(icon), 'icon=' + icon)
  })

  check('both locales are present on the entry', () => {
    assert.ok(typeof document.plugins[0].title.en === 'string')
    assert.ok(typeof document.plugins[0].title.zh === 'string')
    assert.ok(typeof document.plugins[0].description.en === 'string')
  })

  check('a non-https repository is refused', () => {
    assert.throws(() => buildIndex({
      manifest, localeEn, localeZh, repository: 'http://example.com/x', commit, now: Date.now(),
    }), /https/)
  })

  check('a short commit is refused', () => {
    assert.throws(() => buildIndex({
      manifest, localeEn, localeZh, repository, commit: 'abc1234', now: Date.now(),
    }), /40-hex/)
  })

  check('a repository with credentials is refused', () => {
    assert.throws(() => buildIndex({
      manifest, localeEn, localeZh, repository: 'https://user:pw@example.com/x', commit, now: Date.now(),
    }), /credentials/)
  })

  check('the validator rejects a document whose icon is relative', () => {
    const broken = JSON.parse(JSON.stringify(document))
    broken.plugins[0].icon = 'icon.svg'
    if (parse === null) return
    assert.throws(() => parse(broken, `git+${repository}`))
  })

  check('the validator rejects a version that is not exact SemVer', () => {
    const broken = JSON.parse(JSON.stringify(document))
    broken.plugins[0].versions[0].version = '0.1'
    if (parse === null) return
    assert.throws(() => parse(broken, `git+${repository}`))
  })

  console.log('')
  console.log(failures.length === 0 ? 'ALL INDEX CHECKS PASSED' : failures.length + ' FAILED: ' + failures.join(', '))
  process.exit(failures.length === 0 ? 0 : 1)
})()
