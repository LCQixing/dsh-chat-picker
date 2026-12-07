// Pure-function checks for the snapshot body encoding. No DOM, no network:
// the module only touches node:zlib and Buffer, so it can be required directly.
const assert = require('node:assert')

const path = require('node:path')
const file = path.join(__dirname, '..', 'encoding.js')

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

const { encodeBody } = require(file)
const zlib = require('node:zlib')

// A body large enough to cross the compression threshold and repetitive enough
// to compress the way a real snapshot does.
const big = '<!doctype html><meta charset="utf-8"><style>' + '.turn{margin:0 0 12px}'.repeat(200) + '</style><body>'
  + '<div class="turn">中文内容，重复多次以模拟真实对话导出。</div>'.repeat(400) + '</body>'
const small = 'tiny'

check('a body below the threshold stays uncompressed', () => {
  const result = encodeBody(small, 'gzip')
  assert.strictEqual(result.encoding, '')
  assert.strictEqual(result.length, Buffer.byteLength(small, 'utf8'))
})

check('a client that accepts nothing gets an identity body', () => {
  const result = encodeBody(big, '')
  assert.strictEqual(result.encoding, '')
  assert.strictEqual(result.length, Buffer.byteLength(big, 'utf8'))
})

check('gzip is applied when the client accepts it', () => {
  const result = encodeBody(big, 'gzip')
  assert.strictEqual(result.encoding, 'gzip')
  assert.ok(result.length < Buffer.byteLength(big, 'utf8') / 4, 'expected at least 4x smaller, got ' + result.length)
})

check('the reported length matches the wire bytes exactly', () => {
  const result = encodeBody(big, 'gzip')
  assert.strictEqual(result.length, result.body.length)
})

check('gzip output round-trips to the original text', () => {
  const result = encodeBody(big, 'gzip')
  assert.strictEqual(zlib.gunzipSync(result.body).toString('utf8'), big)
})

check('an identity body round-trips to the original text', () => {
  const result = encodeBody(big, '')
  assert.strictEqual(result.body.toString('utf8'), big)
})

check('accept-encoding is matched case-insensitively', () => {
  assert.strictEqual(encodeBody(big, 'GZIP, deflate, br').encoding, 'gzip')
})

check('accept-encoding survives the array form', () => {
  assert.strictEqual(encodeBody(big, ['gzip']).encoding, 'gzip')
})

check('accept-encoding survives a Headers-like object', () => {
  const headers = { get: (name) => (name === 'accept-encoding' ? 'gzip' : null) }
  assert.strictEqual(encodeBody(big, headers).encoding, 'gzip')
})

check('a client accepting only br gets an identity body', () => {
  assert.strictEqual(encodeBody(big, 'br').encoding, '')
})

check('multibyte text is measured in bytes, not characters', () => {
  const text = '中文'.repeat(600)
  const result = encodeBody(text, '')
  assert.strictEqual(result.length, Buffer.byteLength(text, 'utf8'))
  assert.ok(result.length > text.length, 'byte length must exceed character length for CJK')
})

console.log('')
console.log(failures.length === 0 ? 'ALL ENCODING CHECKS PASSED' : failures.length + ' FAILED: ' + failures.join(', '))
process.exit(failures.length === 0 ? 0 : 1)
