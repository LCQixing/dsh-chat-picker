/* Smoke test for dsh-chat-picker: loads the browser bundle with stub globals,
 * runs apply(), and renders the closed and open states once. No network, no DOM. */

const fs = require('node:fs')
const path = require('node:path')

const source = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8')

function makeElement(tag) {
  const element = {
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
    ownerDocument: null,
    appendChild(child) { this.childNodes.push(child); this.children.push(child); return child },
    append(...children) { for (const child of children) this.appendChild(child) },
    prepend(child) { this.childNodes.unshift(child); this.children.unshift(child) },
    remove() {},
    removeAttribute(name) { delete this.attributes[name] },
    setAttribute(name, value) { this.attributes[name] = value },
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null },
    hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) },
    querySelector() { return null },
    querySelectorAll() { return [] },
    closest() { return null },
    cloneNode() { return makeElement(tag) },
    getBoundingClientRect() { return { top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0 } },
    addEventListener() {},
    removeEventListener() {},
    matches() { return false },
  }
  return element
}

const head = makeElement('head')
const body = makeElement('body')
const documentStub = {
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
  __ModuleLoader__: { load: (definition) => { captured = definition } },
}
global.document = documentStub
global.navigator = { language: 'zh-CN', clipboard: { writeText: async () => {} } }
global.MutationObserver = class { observe() {} disconnect() {} }
global.Blob = class { constructor(parts) { this.parts = parts } }
global.URL = { createObjectURL: () => 'blob:test', revokeObjectURL: () => {} }
global.setTimeout = setTimeout

const React = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
  useMemo: (factory) => factory(),
  useCallback: (fn) => fn,
  useRef: (value) => ({ current: value }),
}
const requireStub = (id) => {
  if (id === 'react') return React
  throw new Error('unexpected require: ' + id)
}

// eslint-disable-next-line no-eval
eval(source)

const failures = []
function check(name, condition, detail) {
  if (!condition) failures.push(`${name}${detail === undefined ? '' : ': ' + detail}`)
  console.log(`${condition ? 'ok  ' : 'FAIL'} ${name}${condition || detail === undefined ? '' : ' — ' + detail}`)
}

check('loader captured a definition', captured !== null && captured.id === 'dsh-chat-picker', captured && captured.id)

const plugin = captured.factory(requireStub)
check('plugin exports inject', Array.isArray(plugin.inject) && plugin.inject.includes('slots'))
check('plugin exports apply', typeof plugin.apply === 'function')

const registered = []
const cleanups = []
const ctx = {
  effect(fn, label) {
    const cleanup = fn()
    cleanups.push({ label, cleanup })
    return () => { if (typeof cleanup === 'function') cleanup() }
  },
  locale: { getLocale: () => ({ active: 'zh-CN' }), subscribe: () => () => {} },
  slots: {
    inject(name, callback) { callback() },
    register(options, component) { registered.push({ options, component }); return () => {} },
  },
  get: () => undefined,
}

plugin.apply(ctx)

check('slots registered', registered.length === 4, registered.map((entry) => entry.options.id).join(', '))
const slots = registered.map((entry) => entry.options.name)
check('header entry registered', slots.includes('conversation.session.header.utilities'))
check('composer bridge registered', slots.includes('conversation.composer.dock'))
check('overlay registered', slots.includes('shell.overlay'))
check('general settings row registered', slots.includes('settings.general.item'))
check('effect cleanups collected', cleanups.length >= 3, String(cleanups.length))

const headerRows = registered.filter((item) => item.options.name === 'conversation.session.header.utilities')
const entry = headerRows[0]
const overlay = registered.find((item) => item.options.name === 'shell.overlay')

const closed = overlay.component({})
check('overlay renders nothing while closed', closed === null)

const button = entry.component({ sessionId: 'session-1' })
check('entry renders a button', button && button.type === 'button')
let prevented = 0
button.props.onClick({ preventDefault() { prevented += 1 }, stopPropagation() {}, detail: 1 })
check('entry click opens the picker', window.__dshChatPicker.state().open === true)
check('entry click prevented the default', prevented === 1)

const open = overlay.component({})
check('overlay renders while open', open !== null && open.type === 'div')
const bar = open.children.find((child) => child && child.props && child.props.className === 'dcp-bar')
check('action bar rendered', Boolean(bar))
const labels = []
function walk(node) {
  if (node === null || node === undefined) return
  if (typeof node === 'string') { labels.push(node); return }
  if (Array.isArray(node)) { for (const child of node) walk(child); return }
  if (typeof node !== 'object') return
  if (node.props) {
    if (typeof node.props.children === 'string') labels.push(node.props.children)
    if (Array.isArray(node.props.children)) for (const child of node.props.children) walk(child)
  }
  if (Array.isArray(node.children)) for (const child of node.children) walk(child)
}
walk(bar)
check('bar shows the empty-selection count', labels.some((text) => text.includes('已选 0 组')), labels.join(' | ').slice(0, 120))
check('bar shows the hint', labels.some((text) => text.includes('Esc 退出')))
check('the bar no longer offers a login-link button',
  !labels.some((text) => text.includes('登录链接')),
  labels.join(' | ').slice(0, 160))
check('the bar no longer offers a standalone public-link button',
  !labels.some((text) => text.includes('公网链接') || text.includes('关闭隧道')),
  labels.join(' | ').slice(0, 160))

// An empty selection must explain itself: a disabled button cannot fire
// onClick, so the prompt would never appear.
const barButtons = []
;(function collectButtons(node) {
  if (node === null || node === undefined || typeof node !== 'object') return
  if (node.type === 'button') barButtons.push(node)
  if (Array.isArray(node.children)) for (const child of node.children) collectButtons(child)
  if (Array.isArray(node.props?.children)) for (const child of node.props.children) collectButtons(child)
})(bar)
check('no action button is disabled on an empty selection',
  barButtons.every((item) => item.props.disabled !== true),
  JSON.stringify(barButtons.filter((item) => item.props.disabled === true).map((item) => item.props.children)))

// Click each action button individually and record the notice it produced;
// "退出" legitimately clears the notice, so a global last-write check would
// hide every other button's answer.
const promptByLabel = {}
for (const item of barButtons) {
  if (typeof item.props.onClick !== 'function') continue
  const kids = item.children ?? item.props.children
  const label = Array.isArray(kids) ? String(kids[0] ?? '') : String(kids ?? '')
  try { item.props.onClick({ preventDefault() {}, stopPropagation() {} }) } catch { continue }
  promptByLabel[label] = window.__dshChatPicker.state().notice
}
const prompted = Object.entries(promptByLabel).filter(([, notice]) => typeof notice === 'string' && notice.includes('先勾选'))
check('clicking an action with no selection prompts for a selection',
  prompted.length >= 4,
  JSON.stringify(promptByLabel))

// The link button must be a dropdown exposing exactly the two link kinds.
// The prompt loop above clicked 退出, so re-enter the picker first.
button.props.onClick({ preventDefault() {}, stopPropagation() {} })
const linkButton = barButtons.find((item) => {
  const kids = item.children ?? item.props.children
  const label = Array.isArray(kids) ? String(kids[0] ?? '') : String(kids ?? '')
  return label === '生成链接'
})
check('the link button exists', Boolean(linkButton))
// The bar refuses to open a menu on an empty selection (asserted above), so
// open it through the debug handle to inspect its entries.
window.__dshChatPicker.menu('link')
const opened = overlay.component({})
const menuLabels = []
;(function walkMenu(node) {
  if (node === null || node === undefined || typeof node !== 'object') return
  if (node.props && node.props.className === 'dcp-menu') {
    // entries.map() yields one array-like node whose keys are the indices.
    const raw = node.children ?? node.props.children
    const items = Array.isArray(raw) ? raw.flat() : []
    for (const entry of items) {
      if (entry === null || typeof entry !== 'object') continue
      const flat = []
      ;(function flatten(value) {
        if (typeof value === 'string') { flat.push(value); return }
        if (Array.isArray(value)) { for (const item of value) flatten(item); return }
        if (value !== null && typeof value === 'object') {
          flatten(value.children ?? value.props?.children)
        }
      })(entry)
      menuLabels.push(flat.join(''))
    }
    return
  }
  if (Array.isArray(node.children)) for (const child of node.children) walkMenu(child)
  if (Array.isArray(node.props?.children)) for (const child of node.props.children) walkMenu(child)
})(opened)
check('the link menu offers a LAN link', menuLabels.includes('局域网链接'), JSON.stringify(menuLabels))
check('the link menu offers a public link', menuLabels.includes('公网链接'), JSON.stringify(menuLabels))
check('the link menu always offers the tunnel switch',
  menuLabels.includes('公网隧道'), JSON.stringify(menuLabels))
check('the link menu offers exactly three rows',
  menuLabels.length === 3, JSON.stringify(menuLabels))

// The tunnel switch must read its state, and it must stay in the menu when
// clicked so it can show the state it just moved to.
const labelsFor = (tree) => {
  const found = []
  ;(function walk(node) {
    if (node === null || node === undefined || typeof node !== 'object') return
    if (node.props && node.props.className === 'dcp-menu') {
      const raw = node.children ?? node.props.children
      const items = Array.isArray(raw) ? raw.flat() : []
      for (const entry of items) {
        if (entry === null || typeof entry !== 'object') continue
        const flat = []
        ;(function flatten(value) {
          if (typeof value === 'string') { flat.push(value); return }
          if (Array.isArray(value)) { for (const item of value) flatten(item); return }
          if (value !== null && typeof value === 'object') {
            flatten(value.children ?? value.props?.children)
          }
        })(entry)
        found.push(flat.join(''))
      }
      return
    }
    if (Array.isArray(node.children)) for (const child of node.children) walk(child)
    if (Array.isArray(node.props?.children)) for (const child of node.props.children) walk(child)
  })(tree)
  return found
}

const findSwitch = (tree) => {
  let found = null
  ;(function walk(node) {
    if (found !== null) return
    if (node === null || node === undefined || typeof node !== 'object') return
    if (node.props && node.props.className === 'dcp-menu') {
      // entries.map() yields one array-like node; flatten it the same way
      // labelsFor does, then search inside each entry.
      const raw = node.children ?? node.props.children
      const items = Array.isArray(raw) ? raw.flat() : []
      for (const entry of items) {
        ;(function search(value) {
          if (found !== null || value === null || typeof value !== 'object') return
          if (value.props && value.props.role === 'switch') { found = value; return }
          if (Array.isArray(value.children)) for (const child of value.children) search(child)
          if (Array.isArray(value.props?.children)) for (const child of value.props.children) search(child)
        })(entry)
        if (found !== null) return
      }
      return
    }
    if (Array.isArray(node.children)) for (const child of node.children) walk(child)
    if (Array.isArray(node.props?.children)) for (const child of node.props.children) walk(child)
  })(tree)
  return found
}

window.__dshChatPicker.tunnel({ active: true, url: 'https://example.trycloudflare.com', remainingMs: 60000 })
const openTunnelLabels = labelsFor(overlay.component({}))
check('with a tunnel open the menu still offers the public link',
  openTunnelLabels.includes('公网链接'), JSON.stringify(openTunnelLabels))
check('with a tunnel open the switch still exists',
  openTunnelLabels.includes('公网隧道'), JSON.stringify(openTunnelLabels))
check('with a tunnel open the menu offers exactly three rows',
  openTunnelLabels.length === 3, JSON.stringify(openTunnelLabels))
const onSwitch = findSwitch(overlay.component({}))
check('the switch reports itself as on', onSwitch !== null && onSwitch.props['aria-checked'] === 'true')
check('the switch is highlighted when on', onSwitch !== null && onSwitch.props['data-on'] === '')

window.__dshChatPicker.tunnel({ active: false })
const closedTunnelLabels = labelsFor(overlay.component({}))
check('with no tunnel the switch still exists',
  closedTunnelLabels.includes('公网隧道'), JSON.stringify(closedTunnelLabels))
check('with no tunnel the menu offers exactly three rows',
  closedTunnelLabels.length === 3, JSON.stringify(closedTunnelLabels))
const offSwitch = findSwitch(overlay.component({}))
check('the switch reports itself as off', offSwitch !== null && offSwitch.props['aria-checked'] === 'false')
check('the switch is not highlighted when off', offSwitch !== null && offSwitch.props['data-on'] === undefined)

const debug = window.__dshChatPicker
const generalSlot = registered.find((item) => item.options.id === 'chat-picker-login-link')
const generalRow = generalSlot.component({})
check('general row renders a fragment', generalRow !== null && generalRow.type === React.Fragment)
const generalRows = (generalRow.children || []).filter((child) => child && child.type === 'div')
check('general settings render two rows', generalRows.length === 2, 'rows=' + generalRows.length)
const firstRowButtons = (generalRows[0].children || []).filter((child) => child && child.type === 'button')
check('general row renders the copy button', firstRowButtons.length === 1, 'children=' + JSON.stringify((generalRows[0].children || []).map((child) => child && child.type)))
const secondRowChildren = (generalRows[1].children || []).map((child) => child && child.type)
const collect = (node, out) => {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (node.type === 'input') out.push('input')
  if (Array.isArray(node.children)) for (const child of node.children) collect(child, out)
  if (Array.isArray(node.props?.children)) for (const child of node.props.children) collect(child, out)
  return out
}
const originFound = collect(generalRow, [])
check('origin row renders an input and a save button', originFound.includes('input') && secondRowChildren.includes('button'), 'tree=' + JSON.stringify(originFound))
check('debug handle exposes rows', typeof debug.rows === 'function')
check('debug rows is empty without a transcript', debug.rows().length === 0)
check('debug state reports the session', debug.state().sessionId === 'session-1')

const emptyMarkdown = debug.format('md')
check('markdown builder runs on an empty selection', typeof emptyMarkdown === 'string' && emptyMarkdown.includes('测试会话'), emptyMarkdown.slice(0, 80))
check('html builder runs on an empty selection', debug.format('html').includes('<!doctype html>'))
check('json builder runs on an empty selection', JSON.parse(debug.format('json')).count === 0)

// Two boxes per group with link-by-default and individual cancellation.
const rules = debug.toggleSide
const map = new Map()
rules(map, 'turn-1', 1, 'question', true, (side) => [{ md: side }])
check('ticking the question also ticks the answer', map.get('turn-1').question === true && map.get('turn-1').answer === true)
rules(map, 'turn-1', 1, 'answer', true, (side) => [{ md: side }])
check('unticking the answer keeps only the question', map.get('turn-1').question === true && map.get('turn-1').answer === false)
check('an explicit untick stops auto-linking that group', map.get('turn-1').autoLink === false)
rules(map, 'turn-1', 1, 'question', true, (side) => [{ md: side }])
check('unticking the last side drops the group', map.has('turn-1') === false)
rules(map, 'turn-2', 2, 'question', false, (side) => [{ md: side }])
check('a group without an answer ticks only the question', map.get('turn-2').question === true && map.get('turn-2').answer === false)
rules(map, 'turn-2', 2, 'answer', false, (side) => [{ md: side }])
check('ticking the missing side of a lone group only sets that side', map.get('turn-2').answer === true && map.get('turn-2').question === true)
rules(map, 'turn-2', 2, 'question', false, (side) => [{ md: side }])
check('an empty question side leaves the group alive while the answer is ticked', map.has('turn-2') === true && map.get('turn-2').answer === true)
rules(map, 'turn-2', 2, 'answer', false, (side) => [{ md: side }])
check('cancelling the last side drops the group', map.has('turn-2') === false)

// Question and reply may be numbered as separate turns by the host.
const merge = debug.mergeGroups
const qGroup = (turn) => ({ turn, question: [1], answer: [] })
const aGroup = (turn) => ({ turn, question: [], answer: [1] })
const m1 = merge([qGroup(3), aGroup(4)])
check('split question/reply turns merge into one group', m1.length === 1 && m1[0].question.length === 1 && m1[0].answer.length === 1)
const m2 = merge([qGroup(3), aGroup(4), aGroup(5)])
check('a reply spanning several turns stays one group', m2.length === 1 && m2[0].answer.length === 2)
const m3 = merge([qGroup(3), aGroup(7)])
check('non-contiguous turns stay separate', m3.length === 2)
const m4 = merge([qGroup(3), qGroup(4)])
check('two questions stay two groups', m4.length === 2)

console.log(failures.length === 0 ? '\nALL CHECKS PASSED' : `\n${failures.length} FAILED`)
process.exit(failures.length === 0 ? 0 : 1)
