/* Functional test for dsh-chat-picker's transcript -> Markdown converter.
 * Builds a tiny DOM by hand (no jsdom) and checks the produced Markdown. */

const fs = require('node:fs')
const path = require('node:path')
const source = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8')

// ---------------------------------------------------------------- mini DOM
class TextNode {
  constructor(value) { this.nodeType = 3; this.nodeValue = value }
  get textContent() { return this.nodeValue }
}

class Element {
  constructor(tag) {
    this.nodeType = 1
    this.tagName = String(tag).toUpperCase()
    this.childNodes = []
    this.className = ''
    this.attrs = {}
    this.parentElement = null
    this.dataset = {}
  }
  append(...nodes) { for (const node of nodes) this.appendChild(node) }
  appendChild(node) {
    if (node.parentElement) node.remove()
    node.parentElement = this
    this.childNodes.push(node)
    return node
  }
  prepend(node) { node.parentElement = this; this.childNodes.unshift(node) }
  remove() {
    if (!this.parentElement) return
    const index = this.parentElement.childNodes.indexOf(this)
    if (index >= 0) this.parentElement.childNodes.splice(index, 1)
    this.parentElement = null
  }
  replaceWith(node) {
    const parent = this.parentElement
    if (!parent) return
    const index = parent.childNodes.indexOf(this)
    node.parentElement = parent
    parent.childNodes[index] = node
    this.parentElement = null
  }
  setAttribute(name, value) { this.attrs[name] = String(value) }
  getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null }
  hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) }
  removeAttribute(name) { delete this.attrs[name] }
  get children() { return this.childNodes.filter((node) => node.nodeType === 1) }
  get textContent() {
    let out = ''
    for (const child of this.childNodes) out += child.textContent || ''
    return out
  }
  set textContent(value) {
    this.childNodes = value === '' ? [] : [new TextNode(String(value))]
    for (const child of this.childNodes) child.parentElement = this
  }
  getBoundingClientRect() { return { top: 0, left: 0, bottom: 10, right: 10, width: 10, height: 10 } }
  querySelectorAll(selector) {
    const matches = []
    for (const part of selector.split(',')) {
      const spec = parse(part.trim())
      if (spec) walk(this, spec, matches)
    }
    return matches
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null }
  cloneNode() {
    const copy = new Element(this.tagName)
    copy.className = this.className
    copy.attrs = { ...this.attrs }
    copy.dataset = { ...this.dataset }
    for (const child of this.childNodes) copy.appendChild(child.nodeType === 3 ? new TextNode(child.nodeValue) : child.cloneNode())
    return copy
  }
}

function parse(part) {
  const match = /^([a-zA-Z*][\w-]*)?(?:\[([\w-]+)(?:="([^"]*)")?\])?$/.exec(part)
  if (!match) return null
  return { tag: match[1] ? match[1].toUpperCase() : null, attr: match[2] ?? null, value: match[3] }
}

function walk(node, spec, out) {
  for (const child of node.childNodes) {
    if (child.nodeType !== 1) continue
    const tagOk = spec.tag === null || spec.tag === '*' || child.tagName === spec.tag
    const attrOk = spec.attr === null || child.hasAttribute(spec.attr)
    const valueOk = spec.value === undefined || child.getAttribute(spec.attr) === spec.value
    if (tagOk && attrOk && valueOk) out.push(child)
    walk(child, spec, out)
  }
}

// ---------------------------------------------------------------- fixtures
const doc = {
  documentElement: { lang: 'zh-CN' },
  title: '测试会话',
  head: new Element('head'),
  body: new Element('body'),
  createElement: (tag) => new Element(tag),
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  removeEventListener() {},
}

let captured = null
global.window = {
  innerHeight: 800,
  requestAnimationFrame: (fn) => setTimeout(fn, 0),
  cancelAnimationFrame: () => {},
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
const requireStub = (id) => { if (id === 'react') return React; throw new Error('unexpected require ' + id) }

// eslint-disable-next-line no-eval
eval(source)
const plugin = captured.factory(requireStub)
plugin.apply({
  effect(fn) { fn(); return () => {} },
  locale: { getLocale: () => ({ active: 'zh-CN' }), subscribe: () => () => {} },
  slots: { inject(name, callback) { callback() }, register() { return () => {} } },
  get: () => undefined,
})

// One assistant row with the shapes the converter has to survive.
const row = new Element('div')
row.setAttribute('data-chat-flow-key', 'n1')
row.setAttribute('data-chat-flow-kind', 'assistant-step')
row.setAttribute('data-chat-turn', '3')

const p1 = new Element('p')
p1.append(new TextNode('你好 '))
const strong = new Element('strong'); strong.append(new TextNode('世界')); p1.append(strong)
p1.append(new TextNode(' 以及 '))
const code = new Element('code'); code.append(new TextNode('x = 1')); p1.append(code)
row.append(p1)

const list = new Element('ul')
for (const text of ['第一项', '第二项']) {
  const li = new Element('li')
  li.append(new TextNode(text))
  list.append(li)
}
row.append(list)

const pre = new Element('pre')
const preCode = new Element('code')
preCode.className = 'language-js'
preCode.append(new TextNode('const a = 1\nconsole.log(a)\n'))
pre.append(preCode)
row.append(pre)

const quote = new Element('blockquote')
const quoteP = new Element('p'); quoteP.append(new TextNode('引用一句'))
quote.append(quoteP)
row.append(quote)

const table = new Element('table')
const thead = new Element('thead'); const headRow = new Element('tr')
for (const text of ['名称', '值']) { const th = new Element('th'); th.append(new TextNode(text)); headRow.append(th) }
thead.append(headRow); table.append(thead)
const tbody = new Element('tbody'); const bodyRow = new Element('tr')
for (const text of ['甲', '1']) { const td = new Element('td'); td.append(new TextNode(text)); bodyRow.append(td) }
tbody.append(bodyRow); table.append(tbody)
row.append(table)

// Chrome that must never reach the output.
const copyButton = new Element('button'); copyButton.append(new TextNode('复制'))
row.append(copyButton)
const icon = new Element('svg'); icon.setAttribute('aria-hidden', 'true')
const iconPath = new Element('path'); icon.append(iconPath)
row.append(icon)
const link = new Element('a'); link.setAttribute('href', 'https://example.com/x'); link.append(new TextNode('示例'))
row.append(link)

const md = window.__dshChatPicker.markdown(row).text
const plain = window.__dshChatPicker.plain(row).text

const checks = [
  ['bold', md.includes('**世界**')],
  ['inline code', md.includes('`x = 1`')],
  ['bullet list', md.includes('- 第一项') && md.includes('- 第二项')],
  ['fenced code with language', md.includes('```js') && md.includes('console.log(a)')],
  ['blockquote', md.includes('> 引用一句')],
  ['table header separator', md.includes('| 名称 | 值 |') && md.includes('| --- | --- |')],
  ['link', md.includes('[示例](https://example.com/x)')],
  ['button dropped', !md.includes('复制') && !plain.includes('复制')],
  ['plain text keeps prose', plain.includes('你好 世界 以及 x = 1')],
  ['plain text has no fences', !plain.includes('```')],
  ['plain text keeps code body', plain.includes('const a = 1')],
]

let failed = 0
for (const [name, ok] of checks) {
  if (!ok) failed += 1
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`)
}
console.log('\n--- markdown ---\n' + md)
console.log('\n--- plain ---\n' + plain)
console.log(failed === 0 ? '\nALL MD CHECKS PASSED' : `\n${failed} FAILED`)
process.exit(failed === 0 ? 0 : 1)
