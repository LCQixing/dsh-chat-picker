// Proves 全选 pulls history the transcript has not loaded yet.
//
// Each scenario builds its own document and its own copy of the plugin's real
// history helpers, so a second transcript cannot leak into the first.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert')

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

class Element {
  constructor(tag) {
    this.tagName = tag.toUpperCase()
    this.attributes = {}
    this.children = []
    this.parentElement = null
    this.disabled = false
    this.scrollTop = 0
    this.style = {}
    this.className = ''
    this._listeners = {}
  }
  setAttribute(name, value) { this.attributes[name] = String(value) }
  getAttribute(name) { return name in this.attributes ? this.attributes[name] : null }
  appendChild(child) { child.parentElement = this; this.children.push(child); return child }
  removeChild(child) {
    const at = this.children.indexOf(child)
    if (at >= 0) this.children.splice(at, 1)
    child.parentElement = null
  }
  addEventListener(type, fn) { (this._listeners[type] ||= []).push(fn) }
  click() { for (const fn of this._listeners.click || []) fn({ preventDefault() {}, stopPropagation() {} }) }
  getBoundingClientRect() { return { top: 0, bottom: 10, width: 100, height: 10 } }
  scrollIntoView() { this.scrolledIntoView = true }
  matches(selector) {
    const attr = /^\[([a-z-]+)\]$/i.exec(selector)
    if (attr !== null) return this.getAttribute(attr[1]) !== null
    return this.tagName === selector.toUpperCase()
  }
  querySelector(selector) {
    for (const child of this.children) {
      if (child.matches(selector)) return child
      const nested = child.querySelector(selector)
      if (nested !== null) return nested
    }
    return null
  }
  querySelectorAll(selector) {
    const out = []
    for (const child of this.children) {
      if (child.matches(selector)) out.push(child)
      for (const nested of child.querySelectorAll(selector)) out.push(nested)
    }
    return out
  }
}

const source = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8')
const start = source.indexOf('    /** The host renders this only while older history may still be pulled. */')
const end = source.indexOf('    /** Every selectable leaf row currently rendered, in document order. */')
if (start < 0 || end < 0) throw new Error('could not locate the history helpers')
const helpers = source.slice(start, end)

const ROW_SELECTOR = '[data-chat-flow-key]'
const ROLE_BY_KIND = { user: 'user', steering: 'user', 'assistant-step': 'assistant', 'tool-call': 'tool' }
const isElement = (value) => value instanceof Element

/**
 * Build one fake transcript.
 * @param {{ pages: number, grow: boolean, virtualize: boolean }} options
 */
function makeHost(options) {
  const body = new Element('body')
  const document = {
    body,
    querySelector: (selector) => body.querySelector(selector),
    querySelectorAll: (selector) => body.querySelectorAll(selector),
  }
  const transcriptRoot = () => document.querySelector('[data-conversation-scroll]') || body
  const visible = (element) => {
    const rect = element.getBoundingClientRect()
    return rect.width > 0 || rect.height > 0
  }
  function collectRows() {
    const root = transcriptRoot()
    const rows = []
    let order = 0
    for (const element of Array.from(root.querySelectorAll(ROW_SELECTOR))) {
      const kind = element.getAttribute('data-chat-flow-kind') || ''
      if (ROLE_BY_KIND[kind] === undefined) continue
      if (element.querySelector(ROW_SELECTOR)) continue
      if (!visible(element)) continue
      const key = element.getAttribute('data-chat-flow-key') || `anon-${order}`
      const turn = Number(element.getAttribute('data-chat-turn'))
      rows.push({ element, key, kind, order, turn: Number.isFinite(turn) ? turn : 0 })
      order += 1
    }
    return rows
  }

  const factory = new Function(
    'document', 'isElement', 'transcriptRoot', 'collectRows', 'ROW_SELECTOR',
    `${helpers}\nreturn { historyEdge, mountedRowCount, waitForRows, loadAllHistory, firstVisibleRowKey, restoreRow }`,
  )
  const api = factory(document, isElement, transcriptRoot, collectRows, ROW_SELECTOR)

  const scroller = new Element('div')
  scroller.setAttribute('data-conversation-scroll', '')
  body.appendChild(scroller)

  const edge = new Element('div')
  edge.setAttribute('data-chat-history', 'idle')
  const edgeButton = new Element('button')
  edge.appendChild(edgeButton)
  scroller.appendChild(edge)

  // two rows already mounted, as a session that opened with a window
  for (const turn of [100, 101]) {
    for (const [prefix, kind] of [['q', 'user'], ['a', 'assistant-step']]) {
      const row = new Element('div')
      row.setAttribute('data-chat-flow-key', `${prefix}-${turn}`)
      row.setAttribute('data-chat-flow-kind', kind)
      row.setAttribute('data-chat-turn', String(turn))
      scroller.appendChild(row)
    }
  }

  let nextTurn = 1
  let pagesRemaining = options.pages
  const unmounted = []
  edgeButton.addEventListener('click', () => {
    if (pagesRemaining <= 0) return
    pagesRemaining -= 1
    if (options.grow) {
      for (const [prefix, kind] of [['a', 'assistant-step'], ['q', 'user']]) {
        const row = new Element('div')
        row.setAttribute('data-chat-flow-key', `${prefix}-${nextTurn}`)
        row.setAttribute('data-chat-flow-kind', kind)
        row.setAttribute('data-chat-turn', String(nextTurn))
        scroller.children.unshift(row)
        row.parentElement = scroller
      }
      nextTurn += 1
    }
    if (options.virtualize) {
      const rows = scroller.querySelectorAll(ROW_SELECTOR)
      if (rows.length > 4) {
        const victim = rows[rows.length - 1]
        scroller.removeChild(victim)
        unmounted.push(victim.getAttribute('data-chat-flow-key'))
      }
    }
    if (pagesRemaining === 0) edgeButton.disabled = true
  })

  return { api, scroller, edge, edgeButton, unmounted, document }
}

;(async () => {
  // --- scenario 1: three more pages, virtualiser dropping rows ---
  const host = makeHost({ pages: 3, grow: true, virtualize: true })
  const before = host.api.mountedRowCount()
  const progress = []
  const result = await host.api.loadAllHistory((pages) => progress.push(pages))

  check('the edge is detected', () => {
    const found = host.api.historyEdge()
    assert.ok(found !== null)
    assert.strictEqual(found.button, host.edgeButton)
  })
  check('every page was pulled', () => assert.strictEqual(result.pages, 3, 'pages=' + result.pages))
  check('loading completed', () => assert.strictEqual(result.complete, true))
  check('progress was reported per page', () => assert.deepStrictEqual(progress, [1, 2, 3]))
  check('rows grew beyond the initial window', () => {
    assert.ok(host.api.mountedRowCount() > before, `${before} -> ${host.api.mountedRowCount()}`)
  })
  check('the edge button ended disabled', () => assert.strictEqual(host.edgeButton.disabled, true))
  check('the virtualiser really unmounted rows', () => {
    assert.ok(host.unmounted.length > 0, 'expected at least one unmounted row')
  })

  const again = await host.api.loadAllHistory()
  check('a second pass pulls nothing', () => {
    assert.strictEqual(again.pages, 0)
    assert.strictEqual(again.complete, true)
  })

  // --- scenario 2: an edge that never produces rows must not spin ---
  const stuck = makeHost({ pages: 5, grow: false, virtualize: false })
  const stuckResult = await stuck.api.loadAllHistory()
  check('a stuck edge stops after the stall limit', () => {
    assert.strictEqual(stuckResult.complete, false)
    assert.ok(stuckResult.pages <= 2, 'pages=' + stuckResult.pages)
  })

  // --- scenario 3: no edge at all (all history already present) ---
  const none = makeHost({ pages: 0, grow: true, virtualize: false })
  none.edgeButton.disabled = true
  const noneResult = await none.api.loadAllHistory()
  check('a disabled edge reports nothing to load', () => {
    assert.strictEqual(noneResult.pages, 0)
    assert.strictEqual(noneResult.complete, true)
  })

  // --- scenario 4: the reader's position is recoverable ---
  const anchored = makeHost({ pages: 2, grow: true, virtualize: false })
  const key = anchored.api.firstVisibleRowKey()
  check('a visible row is identified before loading', () => assert.ok(key !== '', 'expected a key'))
  await anchored.api.loadAllHistory()
  anchored.api.restoreRow(key)
  check('the anchored row is scrolled back into view', () => {
    const row = anchored.scroller.querySelectorAll(ROW_SELECTOR)
      .find((item) => item.getAttribute('data-chat-flow-key') === key)
    assert.ok(row !== undefined, 'anchor row should still be mounted')
    assert.strictEqual(row.scrolledIntoView, true)
  })

  console.log('')
  console.log(failures.length === 0 ? 'ALL HISTORY CHECKS PASSED' : failures.length + ' FAILED: ' + failures.join(', '))
  process.exit(failures.length === 0 ? 0 : 1)
})()
