/* Smoke test for the group build of dsh-chat-picker: stub globals, run apply(),
 * render the bar once, and check the two selection rules. */

const fs = require('node:fs')
const path = require('node:path')
const source = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8')

function makeElement(tag) {
  return {
    tagName: String(tag || 'div').toUpperCase(),
    nodeType: 1,
    childNodes: [],
    children: [],
    style: {},
    dataset: {},
    attributes: {},
    textContent: '',
    id: '',
    className: '',
    appendChild(child) { this.childNodes.push(child); this.children.push(child); return child },
    append(...children) { for (const child of children) this.appendChild(child) },
    prepend(child) { this.childNodes.unshift(child); this.children.unshift(child) },
    insertBefore(child) { this.childNodes.unshift(child); this.children.unshift(child); return child },
    get firstChild() { return this.childNodes[0] ?? null },
    remove() {},
    removeAttribute(name) { delete this.attributes[name] },
    setAttribute(name, value) { this.attributes[name] = value },
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null },
    hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) },
    querySelector() { return null },
    querySelectorAll() { return [] },
    closest() { return null },
    cloneNode() { return makeElement(tag) },
    getBoundingClientRect() { return { top: 0, left: 100, bottom: 10, right: 200, width: 100, height: 10 } },
    addEventListener() {},
    removeEventListener() {},
    matches() { return false },
  }
}

const head = makeElement('head')
const body = makeElement('body')
const doc = {
  documentElement: { lang: 'zh-CN' },
  title: '测试会话 - DeepSeek Harness',
  head,
  body,
  createElement: (tag) => makeElement(tag),
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  removeEventListener() {},
}

let captured = null
global.window = {
  innerHeight: 900,
  requestAnimationFrame: (fn) => setTimeout(fn, 0),
  cancelAnimationFrame: (handle) => clearTimeout(handle),
  getComputedStyle: () => ({ display: 'block' }),
  __ModuleLoader__: { load: (definition) => { captured = definition } },
}
global.document = doc
global.navigator = { language: 'zh-CN', clipboard: { writeText: async () => {} } }
global.MutationObserver = class { observe() {} disconnect() {} }
global.Blob = class {}
global.URL = { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }

const React = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
}
const requireStub = (id) => {
  if (id === 'react') return React
  throw new Error('unexpected require: ' + id)
}

// eslint-disable-next-line no-eval
eval(source)

const failures = []
const check = (name, condition, detail) => {
  if (!condition) failures.push(name)
  console.log(`${condition ? 'ok  ' : 'FAIL'} ${name}${condition || detail === undefined ? '' : ' — ' + detail}`)
}

check('loader captured the bundle', captured !== null && captured.id === 'dsh-chat-picker')

const plugin = captured.factory(requireStub)
check('plugin exports apply', typeof plugin.apply === 'function')

const registered = []
plugin.apply({
  effect(fn) { const cleanup = fn(); return () => { if (typeof cleanup === 'function') cleanup() } },
  locale: { getLocale: () => ({ active: 'zh-CN' }), subscribe: () => () => {} },
  slots: { inject(name, callback) { callback() }, register(options, component) { registered.push({ options, component }); return () => {} } },
  get: () => undefined,
})

check('four slots registered', registered.length === 4, String(registered.length))
const entry = registered.find((item) => item.options.name === 'conversation.session.header.utilities')
const overlay = registered.find((item) => item.options.name === 'shell.overlay')
check('overlay renders nothing while closed', overlay.component({}) === null)

const button = entry.component({ sessionId: 's1' })
button.props.onClick({ preventDefault() {}, stopPropagation() {}, detail: 1 })
check('entry opens the picker', window.__dshChatPicker.state().open === true)

const open = overlay.component({})
const labels = []
const walk = (node) => {
  if (node === null || node === undefined) return
  if (typeof node === 'string') { labels.push(node); return }
  if (Array.isArray(node)) { for (const child of node) walk(child); return }
  if (typeof node !== 'object') return
  if (node.props && typeof node.props.children === 'string') labels.push(node.props.children)
  if (Array.isArray(node.children)) for (const child of node.children) walk(child)
}
walk(open)
check('bar counts conversation groups', labels.some((text) => text.includes('已选 0 组')), labels.join(' | ').slice(0, 100))

const debug = window.__dshChatPicker
const rules = debug.toggleSide
const map = new Map()
const capture = (side) => [{ md: side }]
rules(map, 'turn-1', 1, 'question', true, capture)
check('ticking the question ticks the answer', map.get('turn-1').question && map.get('turn-1').answer)
check('the linked answer side is captured too', map.get('turn-1').parts.answer.length === 1)
rules(map, 'turn-1', 1, 'answer', true, capture)
check('unticking the answer leaves the question', map.get('turn-1').question && !map.get('turn-1').answer)
check('an explicit untick stops auto-linking', map.get('turn-1').autoLink === false)
rules(map, 'turn-1', 1, 'question', true, capture)
check('unticking the last side drops the group', map.has('turn-1') === false)

const merge = debug.mergeGroups
const qGroup = (turn) => ({ turn, question: [1], answer: [] })
const aGroup = (turn) => ({ turn, question: [], answer: [1] })
const m1 = merge([qGroup(3), aGroup(4)])
check('split question/reply turns merge', m1.length === 1 && m1[0].answer.length === 1)
const m2 = merge([qGroup(3), aGroup(4), aGroup(5)])
check('a reply spanning turns stays one group', m2.length === 1 && m2[0].answer.length === 2)
const m3 = merge([qGroup(3), aGroup(7)])
check('non-contiguous turns stay separate', m3.length === 2)
const m4 = merge([qGroup(3), qGroup(4)])
check('two questions stay two groups', m4.length === 2)

console.log(failures.length === 0 ? '\nALL CHECKS PASSED' : `\n${failures.length} FAILED`)
process.exit(failures.length === 0 ? 0 : 1)
