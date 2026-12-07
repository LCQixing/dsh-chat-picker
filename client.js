/**
 * Browser half of dsh-chat-picker.
 *
 * Pick any messages in the transcript, then copy them, export a file, or
 * forward them into a composer. Everything is client-side: the plugin reads the
 * rendered Chat flow rows and never touches the Session log.
 *
 * The DOM contract it relies on is the one `ui-chat` already publishes:
 *   - every flow row carries `data-chat-flow-key`, `data-chat-flow-kind`,
 *     `data-chat-turn`;
 *   - rounds carry `data-turn-tail`;
 *   - the transcript scrollport carries `data-conversation-scroll`.
 * Selection is keyed by `data-chat-flow-key`, so it survives scrolling and
 * paging; content is captured when a row is ticked, so an unmounted row keeps
 * exporting the text the user actually ticked.
 *
 * Surfaces:
 *   1. `conversation.session.header.utilities` — the entry button;
 *   2. `shell.overlay` — the action bar and its menus; each row carries its own
 *      tick box, inserted while the picker is open;
 *   3. `conversation.composer.dock` — an invisible bridge that captures the
 *      composer's InputActions face for "forward into the draft".
 */

window.__ModuleLoader__.load({
  id: 'dsh-chat-picker',
  factory(require) {
    'use strict'

    const React = require('react')
    const h = React.createElement

    /**
     * Fixed overlays inside a slot can be re-anchored by any ancestor with a
     * transform, which would corrupt viewport coordinates read from
     * `getBoundingClientRect`. Portal to the body when react-dom is available
     * and degrade to in-place rendering otherwise.
     */
    let createPortal = null
    try {
      const ReactDOM = require('react-dom')
      if (ReactDOM && typeof ReactDOM.createPortal === 'function') createPortal = ReactDOM.createPortal.bind(ReactDOM)
    } catch (error) {
      console.warn('[chat-picker] react-dom unavailable; overlay renders in place', error)
    }

    /** Locale namespace used by the plugin page and its own strings. */
    const NS = 'chat-picker'
    const STYLE_ID = 'dsh-chat-picker-styles'
    const ROW_SELECTOR = '[data-chat-flow-kind][data-chat-turn]'
    /** A single row longer than this is truncated in every output format. */
    const MAX_ROW_CHARS = 20000

    // ------------------------------------------------------------ copy

    const STRINGS = {
      zh: {
        entry: '挑选消息并导出',
        selected: (count, chars) => `已选 ${count} 组 · ${chars} 字`,
        all: '全选',
        allHint: '全选整段会话，包括还没加载出来的更早对话',
        loadingHistory: (pages) => `正在加载更早的对话…（已加载 ${pages} 页）`,
        allSelected: (groups, partial, pages) => partial
          ? `已选 ${groups} 组；更早的历史未能在限时内全部加载`
          : `已全选 ${groups} 组（含更早的历史${pages ? `，共加载 ${pages} 页` : ''}）`,
        historyFailed: '加载更早的对话时出错，已选中当前可见内容',
        clear: '清空',
        copy: '复制',
        link: '生成链接',
        linkHint: '把选中内容存成本机快照，生成链接并自动复制',
        linkLan: '局域网链接',
        linkPublic: '公网链接',
        linkCopied: (url) => `链接已复制：${url}`,
        loginLink: '登录链接',
        loginLinkHint: '复制带令牌的本机登录链接（发给同一 Tailscale 网络的设备打开即登录）',
        loginLinkCopied: '登录链接已复制，在另一台设备浏览器打开即可登录',
        loginLinkMissing: '登录链接未就绪，稍后再试',
        publicOrigin: '对外地址',
        publicOriginHint: '分享链接使用的前缀。客户端里生成链接必须配置它，例如 http://100.110.151.103:3080；浏览器里生成则自动跟随页面地址。留空 = 自动。',
        originSave: '保存',
        originSaved: '已保存',
        originFailed: '保存失败：需要合法的 http(s) 地址',
        linkFailed: '链接生成失败（本机服务未响应）',
        linkEmpty: '先勾选至少一组对话',
        publicLinkHint: '开一条限时公网隧道，把选中内容变成外部服务也能打开的链接（30 分钟自动关闭）',
        publicLinkCopied: (url, minutes) => `公网链接已复制（${minutes} 分钟后自动关闭）：${url}`,
        publicLinkManual: (url) => `公网链接已生成（自动复制被浏览器拒绝，请手动复制）：${url}`,
        publicLinkStarting: '正在开启公网隧道，通常需要 10–40 秒…',
        publicLinkFailed: '公网隧道开启失败',
        publicLinkStop: '关闭隧道',
        publicLinkStopHint: '立即关闭公网隧道，链接随之失效',
        tunnelSwitch: '公网隧道',
        tunnelSwitchHint: '开启后「公网链接」才能被外部服务打开；30 分钟自动关闭',
        tunnelOpened: '公网隧道已开启',
        tunnelClosing: '正在关闭公网隧道…',
        publicLinkStopped: '公网隧道已关闭',
        copyMd: 'Markdown',
        copyText: '纯文本',
        export: '导出',
        exportMd: 'Markdown 文件 (.md)',
        exportHtml: '网页文件 (.html)',
        exportJson: '数据文件 (.json)',
        exportTxt: '纯文本 (.txt)',
        forward: '转发',
        forwardComposer: '填入输入框',
        forwardNew: '新会话（复制后粘贴）',
        forwardCopy: '只复制到剪贴板',
        exit: '退出',
        hint: 'Esc 退出 · Shift 连选 · Ctrl/⌘+A 全选',
        roles: { user: '你', steering: '插话', assistant: '助手', reasoning: '思考', tool: '工具' },
        turn: (n) => `第 ${n} 轮`,
        docTitle: '会话摘录',
        exportedAt: '导出时间',
        copied: (chars) => `已复制 ${chars} 字`,
        copyFailed: '复制失败，请改用导出',
        saved: (name) => `已导出 ${name}`,
        forwarded: '已填入输入框',
        forwardFailed: '没找到输入框，已复制到剪贴板',
        newSessionCopied: '已复制，新建会话里粘贴即可',
        empty: '先勾选至少一条消息',
        truncated: '内容过长，已截断',
      },
      en: {
        entry: 'Pick messages',
        selected: (count, chars) => `${count} groups · ${chars} chars`,
        all: 'All',
        allHint: 'Select the whole session, including older messages not loaded yet',
        loadingHistory: (pages) => `Loading older messages… (${pages} pages so far)`,
        allSelected: (groups, partial, pages) => partial
          ? `Selected ${groups} groups; older history could not be fully loaded in time`
          : `Selected all ${groups} groups (including older history${pages ? `, ${pages} pages loaded` : ''})`,
        historyFailed: 'Could not load older messages; selected what is visible',
        clear: 'Clear',
        copy: 'Copy',
        link: 'Create link',
        linkHint: 'Store the selection as a local snapshot, create a link and copy it automatically',
        linkLan: 'LAN link',
        linkPublic: 'Public link',
        linkCopied: (url) => `Link copied: ${url}`,
        loginLink: 'Login link',
        loginLinkHint: 'Copy the signed local login link (open it on another Tailscale device to sign in)',
        loginLinkCopied: 'Login link copied — open it in another device browser to sign in',
        loginLinkMissing: 'Login link not ready yet, try again shortly',
        publicOrigin: 'Public origin',
        publicOriginHint: 'Prefix for share links. Required when generating links from the desktop client, e.g. http://100.110.151.103:3080; in a browser the page address is followed automatically. Empty = auto.',
        originSave: 'Save',
        originSaved: 'Saved',
        originFailed: 'Save failed: enter a valid http(s) URL',
        linkFailed: 'Link creation failed (local service did not respond)',
        linkEmpty: 'Select at least one group first',
        publicLinkHint: 'Open a time-limited public tunnel and turn the selection into a link outside services can open (closes after 30 minutes)',
        publicLinkCopied: (url, minutes) => `Public link copied (closes in ${minutes} min): ${url}`,
        publicLinkManual: (url) => `Public link ready (the browser refused the automatic copy, copy it by hand): ${url}`,
        publicLinkStarting: 'Opening the public tunnel, usually 10–40 seconds…',
        publicLinkFailed: 'Could not open the public tunnel',
        publicLinkStop: 'Close tunnel',
        publicLinkStopHint: 'Close the public tunnel now; its links stop working',
        tunnelSwitch: 'Public tunnel',
        tunnelSwitchHint: 'Links only open for outside services while this is on; it closes itself after 30 minutes',
        tunnelOpened: 'Public tunnel is on',
        tunnelClosing: 'Closing the public tunnel…',
        publicLinkStopped: 'Public tunnel closed',
        copyMd: 'Markdown',
        copyText: 'Plain text',
        export: 'Export',
        exportMd: 'Markdown file (.md)',
        exportHtml: 'Web page (.html)',
        exportJson: 'Data file (.json)',
        exportTxt: 'Plain text (.txt)',
        forward: 'Forward',
        forwardComposer: 'Insert into composer',
        forwardNew: 'New session (copy then paste)',
        forwardCopy: 'Copy to clipboard only',
        exit: 'Exit',
        hint: 'Esc exits · Shift ranges · Ctrl/⌘+A selects all',
        roles: { user: 'You', steering: 'Steering', assistant: 'Assistant', reasoning: 'Thinking', tool: 'Tool' },
        turn: (n) => `turn ${n}`,
        docTitle: 'Conversation excerpt',
        exportedAt: 'Exported',
        copied: (chars) => `Copied ${chars} chars`,
        copyFailed: 'Copy failed — use Export instead',
        saved: (name) => `Saved ${name}`,
        forwarded: 'Inserted into the composer',
        forwardFailed: 'No composer found — copied to the clipboard',
        newSessionCopied: 'Copied — paste it in a new session',
        empty: 'Tick at least one message first',
        truncated: 'Truncated: the message was too long',
      },
    }

    const ROLE_BY_KIND = {
      user: 'user',
      steering: 'steering',
      'assistant-step': 'assistant',
      'tool-call': 'tool',
    }

    function detectLocale() {
      const lang = String(
        (typeof document !== 'undefined' && document.documentElement.lang) ||
          (typeof navigator !== 'undefined' ? navigator.language : '') ||
          '',
      ).toLowerCase()
      return lang.startsWith('zh') ? 'zh' : 'en'
    }

    // ------------------------------------------------------------ styles

    const CSS = `
.dcp-layer{position:fixed;inset:0;z-index:60;pointer-events:none}
.dcp-ctl{position:static;display:inline-flex;align-items:center;margin:0 0 6px;z-index:auto}
.dcp-box{width:20px;height:20px;padding:0;border-radius:5px;border:1px solid color-mix(in srgb,CanvasText 42%,transparent);background:color-mix(in srgb,Canvas 92%,transparent);cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:13px;line-height:1;color:CanvasText;transition:background .12s,border-color .12s}
.dcp-box:hover{border-color:color-mix(in srgb,CanvasText 68%,transparent)}
.dcp-ctl[data-on] .dcp-box{background:#3b6ef6;border-color:#3b6ef6;color:#fff}
[data-dcp-on]{background:color-mix(in srgb,#3b6ef6 10%,transparent)!important;border-radius:10px;box-shadow:inset 0 0 0 1px color-mix(in srgb,#3b6ef6 24%,transparent)}
.dcp-ctl[data-dcp-flow]{position:static;transform:none;left:auto;top:auto;margin:0 0 6px;display:inline-flex}
.dcp-ctl[data-on]::after{content:'';position:absolute;right:-5px;top:-2px;bottom:-2px;width:2px;border-radius:2px;background:#3b6ef6}
.dcp-bar{--dcp-accent:#3b6ef6;position:fixed;left:50%;transform:translateX(-50%);bottom:calc(var(--dsh-composer-height,118px) + 16px);pointer-events:auto;display:flex;align-items:center;gap:10px;padding:12px 16px;border-radius:16px;border:1px solid color-mix(in srgb,var(--dcp-accent) 26%,transparent);background:color-mix(in srgb,Canvas 95%,transparent);backdrop-filter:blur(14px);box-shadow:0 18px 46px rgba(0,0,0,.26);font-size:13px;color:CanvasText;flex-wrap:wrap;max-width:min(900px,94vw)}
.dcp-count{background:color-mix(in srgb,var(--dcp-accent) 14%,transparent);color:color-mix(in srgb,var(--dcp-accent) 78%,CanvasText);padding:5px 12px;border-radius:999px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}
.dcp-sep{width:1px;height:22px;background:color-mix(in srgb,CanvasText 15%,transparent)}
.dcp-btn{pointer-events:auto;display:inline-flex;align-items:center;gap:5px;padding:7px 13px;border-radius:10px;border:1px solid color-mix(in srgb,CanvasText 18%,transparent);background:transparent;color:inherit;font:inherit;cursor:pointer;white-space:nowrap;transition:background .12s}
.dcp-btn:hover{background:color-mix(in srgb,CanvasText 8%,transparent)}
.dcp-btn[data-accent]{background:var(--dcp-accent);color:#fff;border-color:transparent}
.dcp-btn[data-accent]:hover{background:color-mix(in srgb,var(--dcp-accent) 86%,#fff)}
.dcp-menu{position:absolute;bottom:calc(100% + 8px);left:0;min-width:210px;padding:5px;border-radius:12px;border:1px solid color-mix(in srgb,CanvasText 14%,transparent);background:color-mix(in srgb,Canvas 97%,transparent);box-shadow:0 14px 34px rgba(0,0,0,.24);display:flex;flex-direction:column;gap:2px;z-index:4}
.dcp-item{text-align:left;padding:8px 10px;border-radius:8px;border:0;background:transparent;color:inherit;font:inherit;font-size:13px;cursor:pointer;white-space:nowrap}
.dcp-item:hover{background:color-mix(in srgb,CanvasText 9%,transparent)}
.dcp-switch-row{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:8px 10px;border-radius:8px;font-size:13px;white-space:nowrap}
.dcp-switch{position:relative;flex:none;width:36px;height:20px;padding:0;border-radius:999px;border:1px solid color-mix(in srgb,CanvasText 22%,transparent);background:color-mix(in srgb,CanvasText 10%,transparent);cursor:pointer;transition:background .16s,border-color .16s}
.dcp-switch[data-on]{background:var(--dcp-accent,#3b6ef6);border-color:transparent}
.dcp-switch-knob{position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:color-mix(in srgb,CanvasText 45%,transparent);transition:transform .16s,background .16s}
.dcp-switch[data-on] .dcp-switch-knob{transform:translateX(16px);background:#fff}
.dcp-switch:disabled{cursor:progress;opacity:.6}
.dcp-holder{position:relative;display:inline-flex}
.dcp-notice{flex-basis:100%;font-size:12px;color:color-mix(in srgb,var(--dcp-accent) 70%,CanvasText);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.dcp-hint{flex-basis:100%;font-size:12px;color:color-mix(in srgb,CanvasText 52%,transparent)}
.dcp-entry{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:7px;border:1px solid transparent;background:transparent;color:inherit;cursor:pointer}
.dcp-entry:hover{background:color-mix(in srgb,CanvasText 8%,transparent)}
.dcp-entry[data-on]{background:color-mix(in srgb,#3b6ef6 22%,transparent);border-color:color-mix(in srgb,#3b6ef6 45%,transparent)}
.dcp-entry svg{display:block;width:16px;height:16px}
.dcp-setting-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:16px 0;border-bottom:0.5px solid var(--dsw-alias-border-l2,#e2e2e6)}
.dcp-setting-text{display:flex;flex-direction:column;gap:4px;min-width:0}
.dcp-setting-title{font-size:14px;line-height:20px;color:var(--dsw-alias-label-primary,CanvasText)}
.dcp-setting-desc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,color-mix(in srgb,CanvasText 58%,transparent))}
.dcp-btn-accent{background:#3b6ef6;color:#fff;border-color:transparent}
.dcp-btn-accent:hover{background:color-mix(in srgb,#3b6ef6 86%,#fff)}
.dcp-btn-accent:disabled{opacity:.5}
.dcp-btn[data-muted]{opacity:.55}
.dcp-setting-input{margin-top:6px;width:100%;max-width:420px;padding:6px 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,#e2e2e6);background:transparent;color:inherit;font:inherit;font-size:13px}
.dcp-setting-input:focus{outline:none;border-color:#3b6ef6}
.dcp-setting-saved{margin-top:4px;font-size:12px;color:#0f9b8e}
.dcp-setting-saved[data-failed]{color:#d64545}
`

    // ------------------------------------------------------------ text helpers

    const SKIP_TAGS = new Set([
      'SCRIPT', 'STYLE', 'BUTTON', 'SVG', 'INPUT', 'TEXTAREA', 'SELECT',
      'TEMPLATE', 'NOSCRIPT', 'VIDEO', 'AUDIO', 'CANVAS', 'IFRAME', 'PATH',
    ])
    const HEADING_LEVEL = { H1: 1, H2: 2, H3: 3, H4: 4, H5: 5, H6: 6 }
    const BLOCK_TAGS = new Set([
      'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'HEADER', 'FOOTER', 'ASIDE', 'NAV',
      'FIGURE', 'FIGCAPTION', 'DETAILS', 'SUMMARY', 'DL', 'DT', 'DD',
      'ADDRESS', 'CENTER', 'FORM', 'FIELDSET', 'LI',
    ])
    const STRIP_ATTRS = [
      'data-chat-flow-key', 'data-chat-flow-kind', 'data-chat-turn', 'data-chat-anchor-key',
      'data-chat-node-key', 'data-chat-group-key', 'data-chat-group-part', 'data-turn-tail',
      'data-turn-process-member', 'data-turn-process-hidden', 'data-chat-paging-anchor',
    ]

    function escapeHtml(text) {
      return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
    }

    function collapse(text) {
      return String(text).replace(/[\t\r\n]+/g, ' ').replace(/ {2,}/g, ' ')
    }

    /** Remove the parts of a row that are chrome, not content. */
    function sanitizeClone(element) {
      const clone = element.cloneNode(true)
      const kill = 'button,svg,input,textarea,select,script,style,[data-dcp-ui],[role="tooltip"],[aria-hidden="true"]'
      for (const node of Array.from(clone.querySelectorAll(kill))) node.remove()
      for (const node of Array.from(clone.querySelectorAll('*'))) {
        node.removeAttribute('class')
        node.removeAttribute('style')
        for (const name of STRIP_ATTRS) node.removeAttribute(name)
      }
      for (const image of Array.from(clone.querySelectorAll('img'))) {
        const alt = (image.getAttribute('alt') || '').trim()
        const replacement = clone.ownerDocument.createElement('span')
        replacement.textContent = alt === '' ? '［图片］' : `［图片：${alt}］`
        image.replaceWith(replacement)
      }
      return clone
    }

    function inline(node, mode) {
      let out = ''
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === 3) {
          out += collapse(child.nodeValue || '')
          continue
        }
        if (child.nodeType !== 1) continue
        out += inlineElement(child, mode)
      }
      return out
    }

    function inlineElement(element, mode) {
      const tag = element.tagName
      if (SKIP_TAGS.has(tag)) return ''
      if (tag === 'BR') return '\n'
      if (tag === 'CODE') {
        const code = element.textContent || ''
        return mode === 'md' ? '`' + code.replace(/`/g, 'ˋ') + '`' : code
      }
      if (tag === 'STRONG' || tag === 'B') {
        const body = inline(element, mode)
        return mode === 'md' && body.trim() !== '' ? '**' + body + '**' : body
      }
      if (tag === 'EM' || tag === 'I') {
        const body = inline(element, mode)
        return mode === 'md' && body.trim() !== '' ? '*' + body + '*' : body
      }
      if (tag === 'DEL' || tag === 'S') {
        const body = inline(element, mode)
        return mode === 'md' && body.trim() !== '' ? '~~' + body + '~~' : body
      }
      if (tag === 'A') {
        const href = element.getAttribute('href') || ''
        const body = inline(element, mode).trim()
        if (mode !== 'md' || href === '') return body || href
        return '[' + (body || href) + '](' + href + ')'
      }
      if (tag === 'IMG') {
        const alt = (element.getAttribute('alt') || '').trim()
        return alt === '' ? '［图片］' : `［图片：${alt}］`
      }
      return inline(element, mode)
    }

    function listMarkdown(list, mode) {
      const ordered = list.tagName === 'OL'
      const lines = []
      let index = 1
      for (const item of Array.from(list.children)) {
        if (item.tagName !== 'LI') continue
        // Nested lists are collected separately, so drop them before the
        // inline pass keeps them out of the parent bullet.
        const nested = Array.from(item.children).filter((child) => child.tagName === 'UL' || child.tagName === 'OL')
        for (const child of nested) child.remove()
        const body = inline(item, mode).trim()
        const marker = mode === 'md' ? (ordered ? `${index}. ` : '- ') : '· '
        lines.push(marker + body.replace(/\n+/g, ' '))
        for (const child of nested) {
          const inner = listMarkdown(child, mode)
          if (inner !== '') lines.push(inner.split('\n').map((line) => '  ' + line).join('\n'))
        }
        index += 1
      }
      return lines.join('\n')
    }

    function codeBlock(pre, mode) {
      const codeElement = pre.querySelector('code') || pre
      const source = (codeElement.textContent || '').replace(/\n+$/, '')
      if (mode !== 'md') return source
      const declared = pre.getAttribute('data-language') || pre.getAttribute('data-lang') || ''
      const classNames = `${pre.className || ''} ${codeElement.className || ''}`
      const matched = /language-([\w+#.-]+)/.exec(classNames)
      const language = (declared || (matched ? matched[1] : '')).trim()
      const fence = source.includes('```') ? '````' : '```'
      return `${fence}${language}\n${source}\n${fence}`
    }

    function tableMarkdown(table, mode) {
      const rows = Array.from(table.querySelectorAll('tr'))
      if (rows.length === 0) return ''
      const cells = rows.map((row) => Array.from(row.querySelectorAll('th,td')).map((cell) => inline(cell, mode).trim().replace(/\n+/g, ' ')))
      if (mode !== 'md') return cells.map((line) => line.join(' | ')).join('\n')
      const width = cells.reduce((max, line) => Math.max(max, line.length), 0)
      const pad = (line) => {
        const copy = line.slice()
        while (copy.length < width) copy.push('')
        return '| ' + copy.join(' | ') + ' |'
      }
      const out = [pad(cells[0])]
      out.push('| ' + new Array(width).fill('---').join(' | ') + ' |')
      for (const line of cells.slice(1)) out.push(pad(line))
      return out.join('\n')
    }

    function collectBlocks(node, mode, out) {
      let buffer = ''
      const flush = () => {
        const text = buffer.trim()
        if (text !== '') out.push(text)
        buffer = ''
      }
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === 3) {
          buffer += collapse(child.nodeValue || '')
          continue
        }
        if (child.nodeType !== 1) continue
        const tag = child.tagName
        if (SKIP_TAGS.has(tag)) continue
        if (HEADING_LEVEL[tag]) {
          flush()
          const body = inline(child, mode).trim()
          if (body !== '') out.push(mode === 'md' ? '#'.repeat(HEADING_LEVEL[tag]) + ' ' + body : body)
          continue
        }
        if (tag === 'P') {
          flush()
          const body = inline(child, mode).trim()
          if (body !== '') out.push(body)
          continue
        }
        if (tag === 'UL' || tag === 'OL') {
          flush()
          const body = listMarkdown(child, mode)
          if (body !== '') out.push(body)
          continue
        }
        if (tag === 'PRE') {
          flush()
          const body = codeBlock(child, mode)
          if (body.trim() !== '') out.push(body)
          continue
        }
        if (tag === 'BLOCKQUOTE') {
          flush()
          const body = blocksOf(child, mode).join('\n\n')
          if (body !== '') out.push(mode === 'md' ? body.split('\n').map((line) => '> ' + line).join('\n') : body)
          continue
        }
        if (tag === 'HR') {
          flush()
          if (mode === 'md') out.push('---')
          continue
        }
        if (tag === 'TABLE') {
          flush()
          const body = tableMarkdown(child, mode)
          if (body !== '') out.push(body)
          continue
        }
        if (tag === 'BR') {
          buffer += '\n'
          continue
        }
        if (BLOCK_TAGS.has(tag)) {
          flush()
          collectBlocks(child, mode, out)
          continue
        }
        buffer += inlineElement(child, mode)
      }
      flush()
    }

    function blocksOf(element, mode) {
      const out = []
      collectBlocks(element, mode, out)
      return out
    }

    function truncate(text) {
      if (text.length <= MAX_ROW_CHARS) return { text, truncated: false }
      return { text: text.slice(0, MAX_ROW_CHARS), truncated: true }
    }

    function rowMarkdown(element) {
      return truncate(blocksOf(sanitizeClone(element), 'md').join('\n\n').replace(/\n{3,}/g, '\n\n').trim())
    }

    function rowPlain(element) {
      return truncate(blocksOf(sanitizeClone(element), 'text').join('\n\n').replace(/\n{3,}/g, '\n\n').trim())
    }

    // ------------------------------------------------------------ DOM helpers

    function isElement(node) {
      return Boolean(node) && node.nodeType === 1 && typeof node.getBoundingClientRect === 'function'
    }

    function transcriptRoot() {
      const scroller = document.querySelector('[data-conversation-scroll]')
      if (isElement(scroller)) return scroller
      const first = document.querySelector(ROW_SELECTOR)
      return isElement(first) ? first.parentElement : document.body
    }

    function visible(element) {
      const rect = element.getBoundingClientRect()
      return rect.width > 0 || rect.height > 0
    }

    // ------------------------------------------------------------ history

    /** The host renders this only while older history may still be pulled. */
    const HISTORY_EDGE = '[data-chat-history]'
    /** A very long session must not be able to hang the button forever. */
    const HISTORY_BUDGET_MS = 90_000
    /** Safety net against a host that keeps re-enabling the edge button. */
    const HISTORY_MAX_PAGES = 400
    /** Two consecutive pages that add no rows means the edge is stuck. */
    const HISTORY_MAX_STALLS = 2

    /**
     * The host's own "load older" control. Using it keeps this plugin free of
     * any session-service coupling: the host decides what a page is.
     * @returns {{ edge: Element, button: Element } | null}
     */
    function historyEdge() {
      const edge = document.querySelector(HISTORY_EDGE)
      if (!isElement(edge)) return null
      const button = edge.querySelector('button')
      if (!isElement(button)) return null
      return { edge, button }
    }

    /** How many selectable rows are mounted right now. */
    function mountedRowCount() {
      return document.querySelectorAll(ROW_SELECTOR).length
    }

    /**
     * Wait until more rows are mounted than before.
     * @param {number} before
     * @param {number} timeout
     * @returns {Promise<boolean>} whether the row count grew
     */
    function waitForRows(before, timeout) {
      return new Promise((resolve) => {
        const deadline = Date.now() + timeout
        const tick = () => {
          if (mountedRowCount() > before) {
            resolve(true)
            return
          }
          if (Date.now() >= deadline) {
            resolve(false)
            return
          }
          setTimeout(tick, 120)
        }
        tick()
      })
    }

    /**
     * Pull every older history page the host still has, selecting as we go.
     *
     * Selecting per page is not an optimisation: the transcript is virtualised,
     * so rows that scroll out of the window unmount. Selection is keyed by
     * `data-chat-flow-key` and captures its text when ticked, so a row selected
     * before it unmounted still exports — but a row that unmounted before
     * anything ticked it would be lost for good.
     * @param {(pages: number) => void} [onProgress]
     * @returns {Promise<{ pages: number, complete: boolean }>}
     */
    async function loadAllHistory(onProgress) {
      const deadline = Date.now() + HISTORY_BUDGET_MS
      let pages = 0
      let stalls = 0
      while (pages < HISTORY_MAX_PAGES && Date.now() < deadline) {
        const edge = historyEdge()
        // Absent or disabled means the host has nothing older to give.
        if (edge === null || edge.button.disabled) return { pages, complete: true }
        const before = mountedRowCount()
        edge.button.click()
        // The host may hold a pulled page until the viewport reaches the edge.
        const scroller = document.querySelector('[data-conversation-scroll]')
        if (isElement(scroller)) scroller.scrollTop = 0
        pages += 1
        if (typeof onProgress === 'function') onProgress(pages)
        const grew = await waitForRows(before, 4000)
        if (!grew) {
          stalls += 1
          if (stalls >= HISTORY_MAX_STALLS) return { pages, complete: false }
        } else {
          stalls = 0
        }
      }
      return { pages, complete: false }
    }

    /** The key of the first row the reader can see, used to restore position. */
    function firstVisibleRowKey() {
      const scroller = document.querySelector('[data-conversation-scroll]')
      const top = isElement(scroller) ? scroller.getBoundingClientRect().top : 0
      for (const row of collectRows()) {
        if (row.element.getBoundingClientRect().bottom > top) return row.key
      }
      return ''
    }

    /** Bring a previously visible row back into view after history prepended. */
    function restoreRow(key) {
      if (key === '') return
      for (const row of collectRows()) {
        if (row.key === key) {
          row.element.scrollIntoView({ block: 'start' })
          return
        }
      }
    }

    /** Every selectable leaf row currently rendered, in document order. */
    function collectRows() {
      const root = transcriptRoot()
      if (!root) return []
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

    // ------------------------------------------------------------ store

    /** Which side of a conversation group a row belongs to. */
    function sideOfKind(kind) {
      return kind === 'user' || kind === 'steering' ? 'question' : 'answer'
    }

    /**
     * Rendered rows grouped into a question side and an answer side. A single
     * reply is several `assistant-step` rows, so the group — not the row — is the
     * selectable unit.
     */
    function collectGroups() {
      const groups = new Map()
      for (const row of collectRows()) {
        const key = `turn-${row.turn}`
        let group = groups.get(key)
        if (!group) {
          group = { key, turn: row.turn, order: row.order, question: [], answer: [] }
          groups.set(key, group)
        }
        group[sideOfKind(row.kind)].push(row)
      }
      const list = Array.from(groups.values())
        .sort((left, right) => left.turn - right.turn || left.order - right.order)
      return mergeGroups(list)
    }

    /**
     * A reply is sometimes numbered as its own turn. A question-only group then
     * adopts the answer-only groups that follow it while their turn numbers stay
     * contiguous, so one question and its whole reply stay one group. Pure, so it
     * can be tested without a DOM.
     */
    function mergeGroups(groups) {
      const merged = []
      for (const group of groups) {
        const host = merged[merged.length - 1]
        const adoptable = host !== undefined &&
          host.question.length > 0 &&
          group.question.length === 0 &&
          (host.turnEnd === group.turn || host.turnEnd + 1 === group.turn)
        if (adoptable) {
          host.answer.push(...group.answer)
          host.turnEnd = Math.max(host.turnEnd, group.turn)
          continue
        }
        group.turnEnd = group.turn
        merged.push(group)
      }
      return merged
    }

    /**
     * A row inside a folded process group keeps its layout box (overflow hidden
     * clips the painting, not the geometry), so a control inserted there is real
     * but invisible. Detect that state through the group's own markers: the seat
     * carries `data-step-process` and adds `data-group-expanded-mode` only when
     * open.
     */
    function inCollapsedGroup(element) {
      let node = element.parentElement
      while (isElement(node)) {
        if (node.hasAttribute('data-step-process') && !node.hasAttribute('data-group-expanded-mode')) return true
        node = node.parentElement
      }
      return false
    }

    /**
     * The reply box belongs on visible reply text. Tool and reasoning rows fold
     * into the collapsed process group, so they are skipped; when a turn carries
     * no visible reply at all, the anchor falls back to the process group's own
     * root, which always has a box.
     */
    function answerAnchor(group) {
      const rows = group.answer
      if (rows.length === 0) return null
      for (const row of rows) {
        if (row.element.getAttribute('data-chat-group-part') === 'response' && !inCollapsedGroup(row.element)) return row.element
      }
      for (const row of rows) {
        if (!inCollapsedGroup(row.element)) return row.element
      }
      const root = rows[0].element.closest('[data-step-process]')
      return isElement(root) ? root : rows[0].element
    }

    /**
     * Ticking a side ticks the other side too; unticking drops only that side,
     * and a group with no sides left disappears. Pure, so the rule can be tested
     * without a DOM: `capture(side)` supplies the content snapshot.
     */
    function toggleSide(map, key, turn, side, siblingExists, capture) {
      const other = side === 'question' ? 'answer' : 'question'
      const entry = map.get(key)
      if (entry && entry[side]) {
        entry[side] = false
        entry.autoLink = false
        if (!entry.question && !entry.answer) map.delete(key)
        return map
      }
      const next = entry ?? { turn, question: false, answer: false, autoLink: true, parts: { question: [], answer: [] } }
      if (next.parts[side].length === 0) next.parts[side] = capture(side)
      next[side] = true
      if (siblingExists) {
        if (next.parts[other].length === 0) next.parts[other] = capture(other)
        next[other] = true
      }
      map.set(key, next)
      return map
    }

    function createStore() {
      const state = { open: false, sessionId: '', selected: new Map(), notice: '', menu: '', busy: false, revision: 0 }
      const listeners = new Set()
      let anchorKey = ''

      const emit = () => {
        state.revision += 1
        for (const listener of Array.from(listeners)) {
          try {
            listener()
          } catch (error) {
            console.warn('[chat-picker] listener failed', error)
          }
        }
      }

      const captureRow = (row) => {
        const markdown = rowMarkdown(row.element)
        const plain = rowPlain(row.element)
        const clone = sanitizeClone(row.element)
        const html = truncate(typeof clone.outerHTML === 'string' ? clone.outerHTML : '')
        return {
          el: row.element,
          len: (row.element.textContent || '').length,
          md: markdown.text,
          text: plain.text,
          html: html.text,
          truncated: markdown.truncated || plain.truncated,
        }
      }

      const captureSide = (group, side) => group[side].map((row) => captureRow(row))

      const api = {
        state,
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        notify(notice) {
          state.notice = notice
          emit()
        },
        enter(sessionId) {
          state.open = true
          state.sessionId = String(sessionId || '')
          state.selected.clear()
          state.menu = ''
          state.notice = ''
          anchorKey = ''
          emit()
        },
        exit() {
          if (!state.open) return
          state.open = false
          state.selected.clear()
          state.menu = ''
          state.notice = ''
          anchorKey = ''
          emit()
        },
        setMenu(menu) {
          state.menu = state.menu === menu ? '' : menu
          emit()
        },
        /** Select one side (used by range selection and select-all). */
        selectSide(group, side) {
          const entry = state.selected.get(group.key)
          if (entry && entry[side]) return
          toggleSide(
            state.selected,
            group.key,
            group.turn,
            side,
            group[side === 'question' ? 'answer' : 'question'].length > 0,
            (which) => captureSide(group, which),
          )
        },
        toggle(key, side, shift) {
          const groups = collectGroups()
          const index = groups.findIndex((group) => group.key === key)
          if (index < 0) return
          const anchorIndex = groups.findIndex((group) => group.key === anchorKey)
          if (shift && anchorIndex >= 0 && anchorIndex !== index) {
            const from = Math.min(anchorIndex, index)
            const to = Math.max(anchorIndex, index)
            for (const group of groups.slice(from, to + 1)) {
              api.selectSide(group, 'question')
              api.selectSide(group, 'answer')
            }
          } else {
            const group = groups[index]
            toggleSide(
              state.selected,
              key,
              group.turn,
              side,
              group[side === 'question' ? 'answer' : 'question'].length > 0,
              (which) => captureSide(group, which),
            )
          }
          anchorKey = key
          state.notice = ''
          emit()
        },
        /** Locate the group and side that own one rendered row. */
        resolveRow(element) {
          for (const group of collectGroups()) {
            if (group.question.some((row) => row.element === element)) return { key: group.key, side: 'question' }
            if (group.answer.some((row) => row.element === element)) return { key: group.key, side: 'answer' }
          }
          return null
        },
        /**
         * Late content: capture rows that appeared after their side was ticked,
         * and honour the group's auto-link flag, so "tick one, both ticked" holds
         * even when the reply renders later.
         */
        reconcile(groups) {
          let changed = false
          for (const group of groups) {
            const entry = state.selected.get(group.key)
            if (!entry) continue
            for (const side of ['question', 'answer']) {
              for (const row of group[side]) {
                const known = entry.parts[side].find((part) => part.el === row.element)
                const len = (row.element.textContent || '').length
                if (known === undefined) {
                  entry.parts[side].push(captureRow(row))
                  if (entry.autoLink) entry[side] = true
                  changed = true
                  continue
                }
                if (known.len === len) continue
                const refreshed = captureRow(row)
                known.len = refreshed.len
                known.md = refreshed.md
                known.text = refreshed.text
                known.html = refreshed.html
                known.truncated = refreshed.truncated
                changed = true
              }
            }
          }
          return changed
        },
        selectAll() {
          for (const group of collectGroups()) {
            api.selectSide(group, 'question')
            api.selectSide(group, 'answer')
          }
          emit()
        },
        clear() {
          state.selected.clear()
          anchorKey = ''
          emit()
        },
        /** Selected sides as export items, questions before their answers. */
        items() {
          const out = []
          for (const [key, entry] of Array.from(state.selected.entries())) {
            for (const side of ['question', 'answer']) {
              if (!entry[side]) continue
              const parts = entry.parts[side]
              if (parts.length === 0) continue
              out.push({
                key: `${key}|${side}`,
                kind: side === 'question' ? 'user' : 'assistant-step',
                turn: entry.turn,
                role: side === 'question' ? 'user' : 'assistant',
                isReasoning: false,
                md: parts.map((part) => part.md).filter((value) => value !== '').join('\n\n'),
                text: parts.map((part) => part.text).filter((value) => value !== '').join('\n\n'),
                html: parts.map((part) => part.html).filter((value) => value !== '').join('\n'),
                truncated: parts.some((part) => part.truncated),
              })
            }
          }
          return out.sort((left, right) => {
            if (left.turn !== right.turn) return left.turn - right.turn
            return left.role === 'user' ? -1 : 1
          })
        },
        /** How many conversation groups are selected. */
        groupCount() {
          return state.selected.size
        },
      }
      return api
    }

    // ------------------------------------------------------------ output

    function roleLabel(item, strings) {
      if (item.isReasoning) return strings.roles.reasoning
      return strings.roles[item.role] || strings.roles.assistant
    }

    function stamp() {
      const now = new Date()
      const pad = (value) => String(value).padStart(2, '0')
      return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`
    }

    function buildMarkdown(items, meta, strings) {
      const lines = [`# ${meta.title || strings.docTitle}`, '']
      lines.push(`> ${strings.exportedAt} ${new Date().toLocaleString()}`)
      lines.push(`> ${strings.selected(items.length, items.reduce((sum, item) => sum + item.md.length, 0))}`)
      lines.push('')
      items.forEach((item, index) => {
        lines.push('---', '')
        const heading = `${index + 1}. ${roleLabel(item, strings)}` + (item.turn ? ` · ${strings.turn(item.turn)}` : '')
        lines.push(`### ${heading}`, '')
        lines.push(item.md || '')
        lines.push('')
      })
      return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'
    }

    function buildPlain(items, meta, strings) {
      const lines = [meta.title || strings.docTitle, '']
      items.forEach((item, index) => {
        const heading = `${index + 1}. ${roleLabel(item, strings)}` + (item.turn ? ` · ${strings.turn(item.turn)}` : '')
        lines.push(`—— ${heading} ——`, '', item.text || '', '')
      })
      return lines.join('\n').trim() + '\n'
    }

    function buildHtml(items, meta, strings) {
      const sections = items.map((item, index) => {
        const heading = `${index + 1}. ${escapeHtml(roleLabel(item, strings))}` +
          (item.turn ? ` · ${escapeHtml(strings.turn(item.turn))}` : '')
        const body = item.html
          ? `<div class="dcp-body" data-role="${escapeHtml(item.role)}">${item.html}</div>`
          : `<pre class="dcp-plain">${escapeHtml(item.md)}</pre>`
        return `<section class="dcp-item"><h2>${heading}</h2>${body}</section>`
      }).join('\n')
      return `<!doctype html>
<html lang="${escapeHtml(strings === STRINGS.zh ? 'zh' : 'en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(meta.title || strings.docTitle)}</title>
<style>
:root{color-scheme:light dark}
body{margin:0;padding:32px 20px 64px;font:15px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue","PingFang SC","Microsoft YaHei",sans-serif;background:#fff;color:#1a1a1a}
main{max-width:820px;margin:0 auto}
h1{font-size:22px;margin:0 0 8px}
.dcp-meta{color:#666;font-size:13px;margin:0 0 28px}
.dcp-item{border-top:1px solid #e5e5e5;padding:18px 0}
.dcp-item>h2{font-size:13px;font-weight:600;color:#666;margin:0 0 10px}
.dcp-body>:first-child{margin-top:0}
.dcp-body>:last-child{margin-bottom:0}
.dcp-body p,.dcp-body ul,.dcp-body ol,.dcp-body pre,.dcp-body blockquote,.dcp-body table{margin:0 0 12px}
.dcp-body h1,.dcp-body h2,.dcp-body h3,.dcp-body h4{font-size:1.05em;margin:16px 0 8px}
.dcp-body ul,.dcp-body ol{padding-left:22px}
.dcp-body pre{background:#f6f6f7;border:1px solid #e6e6e8;border-radius:8px;padding:12px;overflow:auto;font-size:13px;line-height:1.55}
.dcp-body code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.92em}
.dcp-body :not(pre)>code{background:#f1f1f3;border-radius:4px;padding:1px 4px}
.dcp-body blockquote{margin-left:0;padding:2px 0 2px 12px;border-left:3px solid #d8d8dc;color:#555}
.dcp-body table{border-collapse:collapse;width:100%;font-size:14px}
.dcp-body th,.dcp-body td{border:1px solid #e2e2e5;padding:6px 8px;text-align:left;vertical-align:top}
.dcp-body a{color:#2b6cb0}
.dcp-plain{white-space:pre-wrap;word-break:break-word;font:inherit;margin:0}
@media (prefers-color-scheme:dark){body{background:#151517;color:#e6e6e6}.dcp-item{border-color:#2a2a2e}.dcp-meta,.dcp-item>h2{color:#9a9a9a}.dcp-body pre{background:#1d1d20;border-color:#2f2f34}.dcp-body :not(pre)>code{background:#26262b}.dcp-body blockquote{border-color:#3a3a40;color:#b4b4bb}.dcp-body th,.dcp-body td{border-color:#2f2f34}.dcp-body a{color:#7aa7e0}}
</style>
</head>
<body><main>
<h1>${escapeHtml(meta.title || strings.docTitle)}</h1>
<p class="dcp-meta">${escapeHtml(strings.exportedAt)} ${escapeHtml(new Date().toLocaleString())} · ${escapeHtml(strings.selected(items.length, items.reduce((sum, item) => sum + item.text.length, 0)))}</p>
${sections}
</main></body>
</html>
`
    }

    function buildJson(items, meta) {
      return JSON.stringify({
        title: meta.title || '',
        sessionId: meta.sessionId || '',
        exportedAt: new Date().toISOString(),
        count: items.length,
        items: items.map((item) => ({
          turn: item.turn,
          kind: item.kind,
          role: item.role,
          reasoning: item.isReasoning,
          markdown: item.md,
          text: item.text,
        })),
      }, null, 2)
    }

    // ------------------------------------------------------------ io

    async function writeClipboard(text) {
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(text)
          return true
        }
      } catch (error) {
        console.warn('[chat-picker] clipboard API refused', error)
      }
      try {
        const area = document.createElement('textarea')
        area.value = text
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.top = '-1000px'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        const ok = document.execCommand('copy')
        area.remove()
        return ok
      } catch (error) {
        console.warn('[chat-picker] clipboard fallback failed', error)
        return false
      }
    }

    /**
     * Copy a value that is not known yet, without losing the click's user
     * gesture. `navigator.clipboard.writeText` re-checks the gesture when it
     * runs, and the gesture only lives a few seconds — so any flow slower than
     * that (opening a tunnel takes 10–40s) fails on the first click and only
     * works on the second. `ClipboardItem` accepts a Promise for the blob and
     * validates the gesture at `write()` time instead, which keeps a slow
     * producer legal.
     * @param {Promise<string>} textPromise
     * @returns {Promise<boolean>} whether the text reached the clipboard
     */
    async function writeClipboardDeferred(textPromise) {
      const settled = textPromise.then(
        (text) => ({ ok: true, text: typeof text === 'string' ? text : '' }),
        () => ({ ok: false, text: '' }),
      )
      try {
        if (
          typeof ClipboardItem === 'function'
          && navigator.clipboard
          && typeof navigator.clipboard.write === 'function'
        ) {
          // Rejecting this promise would make write() throw, so it resolves to
          // an empty string on failure and the caller reports the real error.
          const blob = settled.then((result) => new Blob([result.text], { type: 'text/plain' }))
          await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
          const result = await settled
          return result.ok && result.text !== ''
        }
      } catch (error) {
        console.warn('[chat-picker] deferred clipboard refused', error)
      }
      // No ClipboardItem support: the gesture is already spent, so this is
      // best-effort and the caller falls back to showing the URL.
      const result = await settled
      if (!result.ok || result.text === '') return false
      return writeClipboard(result.text)
    }

    function download(name, text, mime) {
      const blob = new Blob([text], { type: `${mime};charset=utf-8` })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = name
      link.rel = 'noopener'
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 15000)
      return name
    }

    /**
     * Per-row tick boxes. Each control is anchored inside its own row, so the
     * browser's layout decides the position: no viewport measuring, no drift
     * while the transcript scrolls or reflows. Rows are restored on exit.
     */
    /**
     * Two tick boxes per conversation group: one at the first question row, one
     * at the first answer row. Both are inserted inside those rows, so layout
     * decides the position — the same rows that already carry a box in this
     * build, only fewer of them. A row without a box of its own still gets one,
     * laid out in flow, so a side can never lose its box.
     */
    function createRowControls(store) {
      const touched = new Map()
      const marked = new Set()
      let frame = 0

      const isOurs = (node) => {
        if (!node) return false
        const element = node.nodeType === 1 ? node : node.parentElement
        if (!element) return false
        return Boolean(element.closest('[data-dcp-ui]'))
      }

      const owns = (record) => {
        const added = Array.from(record.addedNodes)
        const removed = Array.from(record.removedNodes)
        // A removed control is exactly the case that needs a resync: React may
        // drop foreign children when it re-renders a row it owns.
        const controlRemoved = removed.some((node) => node.nodeType === 1 &&
          (node.matches('[data-dcp-ctl]') || node.querySelector('[data-dcp-ctl]') !== null))
        if (controlRemoved) return false
        const changed = added.concat(removed)
        if (changed.length === 0) return isOurs(record.target)
        return changed.every(isOurs)
      }

      const parseKey = (key) => {
        const cut = key.lastIndexOf('|')
        return cut < 0 ? { groupKey: key, side: 'answer' } : { groupKey: key.slice(0, cut), side: key.slice(cut + 1) }
      }

      const create = (element, key) => {
        const style = window.getComputedStyle(element)
        const inFlow = style.display === 'contents'
        if (!inFlow && !touched.has(element)) {
          touched.set(element, element.style.position)
          element.style.position = 'relative'
        }
        const control = document.createElement('span')
        control.className = 'dcp-ctl'
        if (inFlow) control.setAttribute('data-dcp-flow', '')
        control.setAttribute('data-dcp-ui', '')
        control.setAttribute('data-dcp-ctl', '')
        control.setAttribute('data-dcp-key', key)
        const box = document.createElement('button')
        box.type = 'button'
        box.className = 'dcp-box'
        box.addEventListener('click', (event) => {
          event.preventDefault()
          event.stopPropagation()
          const parsed = parseKey(control.getAttribute('data-dcp-key') || '')
          store.toggle(parsed.groupKey, parsed.side, event.shiftKey)
        })
        control.appendChild(box)
        if (!inFlow && element.getBoundingClientRect().left < 40) control.setAttribute('data-edge', '')
        element.insertBefore(control, element.firstChild)
        return control
      }

      const paint = (control, key, side, selected) => {
        control.setAttribute('data-dcp-key', key)
        control.setAttribute('data-dcp-side', side)
        if (selected) control.setAttribute('data-on', '')
        else control.removeAttribute('data-on')
        const box = control.firstElementChild
        if (box) {
          box.textContent = selected ? '✓' : ''
          box.setAttribute('aria-pressed', selected ? 'true' : 'false')
          const who = side === 'question' ? '问题' : '回复'
          box.setAttribute('aria-label', selected ? `取消勾选${who}` : `勾选${who}`)
        }
      }

      /** Tint every row of a selected group so the pick is visible in the flow. */
      const mark = (element, on) => {
        if (on) {
          if (!element.hasAttribute('data-dcp-on')) element.setAttribute('data-dcp-on', '')
          marked.add(element)
          return
        }
        if (element.hasAttribute('data-dcp-on')) element.removeAttribute('data-dcp-on')
        marked.delete(element)
      }

      const sync = () => {
        if (!store.state.open) {
          dispose()
          return
        }
        const groups = collectGroups()
        if (store.reconcile(groups)) store.notify('')
        const wanted = new Map()
        const liveRows = new Set()
        for (const group of groups) {
          const entry = store.state.selected.get(group.key)
          const selected = Boolean(entry)
          for (const row of [...group.question, ...group.answer]) {
            liveRows.add(row.element)
            mark(row.element, selected)
          }
          const question = group.question[0]
          const answer = answerAnchor(group)
          if (question !== undefined && !inCollapsedGroup(question.element)) wanted.set(question.element, `${group.key}|question`)
          else if (question !== undefined) wanted.set(question.element.closest('[data-step-process]') ?? question.element, `${group.key}|question`)
          if (answer !== null) wanted.set(answer, `${group.key}|answer`)
        }
        for (const element of Array.from(marked)) {
          if (!liveRows.has(element)) mark(element, false)
        }
        const live = new Set()
        for (const [element, key] of wanted) {
          live.add(element)
          let control = element.querySelector(':scope > [data-dcp-ctl]')
          if (control === null) control = create(element, key)
          const parsed = parseKey(key)
          const entry = store.state.selected.get(parsed.groupKey)
          paint(control, key, parsed.side, Boolean(entry && entry[parsed.side]))
        }
        for (const stray of Array.from(document.querySelectorAll('[data-dcp-ctl]'))) {
          const host = stray.parentElement
          if (!host || (!live.has(host) && !inCollapsedGroup(host))) stray.remove()
        }
      }

      const dispose = () => {
        for (const stray of Array.from(document.querySelectorAll('[data-dcp-ctl]'))) stray.remove()
        for (const element of Array.from(marked)) mark(element, false)
        marked.clear()
        for (const [element, position] of touched) {
          if (position === '') element.style.removeProperty('position')
          else element.style.position = position
        }
        touched.clear()
      }

      const schedule = () => {
        if (frame !== 0) return
        frame = window.requestAnimationFrame(() => {
          frame = 0
          sync()
        })
      }

      return { sync, schedule, dispose, owns }
    }

    // ------------------------------------------------------------ components

    function IconPicker() {
      return h(
        'svg',
        { viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('rect', { x: 1.5, y: 2.5, width: 3, height: 3, rx: 0.8, stroke: 'currentColor', strokeWidth: 1.2 }),
        h('rect', { x: 1.5, y: 10.5, width: 3, height: 3, rx: 0.8, stroke: 'currentColor', strokeWidth: 1.2 }),
        h('path', { d: 'M6.8 4h7.7M6.8 12h7.7', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }),
      )
    }

    function IconLink() {
      return h(
        'svg',
        { viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', {
          d: 'M6.5 9.5 9.5 6.5M7 4.5 8.8 2.7a2.6 2.6 0 0 1 3.7 0l0.8 0.8a2.6 2.6 0 0 1 0 3.7L11.5 9',
          stroke: 'currentColor',
          strokeWidth: 1.2,
          strokeLinecap: 'round',
        }),
        h('path', {
          d: 'M9.5 6.5 6.5 9.5M9 11.5 7.2 13.3a2.6 2.6 0 0 1-3.7 0l-0.8-0.8a2.6 2.6 0 0 1 0-3.7L4.5 7',
          stroke: 'currentColor',
          strokeWidth: 1.2,
          strokeLinecap: 'round',
        }),
      )
    }

    function useRevision(store) {
      const [, setTick] = React.useState(0)
      React.useEffect(() => store.subscribe(() => setTick((value) => value + 1)), [store])
    }

    function createComponents(store, stringsFor, actions, getTunnelState, getTunnelBusy) {
      /** Session Header entry: toggles the picker for this Session. */
      function EntryButton(props) {
        useRevision(store)
        const sessionId = String(props.sessionId ?? '')
        React.useEffect(() => {
          if (store.state.open && store.state.sessionId !== sessionId) store.exit()
        }, [sessionId])
        const active = store.state.open && store.state.sessionId === sessionId
        const strings = stringsFor()
        return h(
          'button',
          {
            type: 'button',
            className: 'dcp-entry',
            'data-dcp-ui': '',
            'data-on': active ? '' : undefined,
            title: strings.entry,
            'aria-label': strings.entry,
            'aria-pressed': active,
            onClick: (event) => {
              event.preventDefault()
              event.stopPropagation()
              if (active) {
                store.exit()
                return
              }
              store.enter(sessionId)
              // Detect the tunnel state so the switch is honest from the first
              // menu open. Opening a tunnel stays an explicit user choice.
              void actions.syncTunnel()
            },
          },
          h(IconPicker),
        )
      }

      /** Invisible composer bridge: keeps the InputActions face reachable. */
      function ComposerBridge(props) {
        React.useEffect(() => {
          actions.setComposer(props.inputActions ?? null, String(props.sessionId ?? ''))
          return () => actions.clearComposer(String(props.sessionId ?? ''))
        }, [props.inputActions, props.sessionId])
        return null
      }

      /** Frame-wide overlay: the action bar and its menus. */
      function Overlay() {
        useRevision(store)
        const open = store.state.open
        const strings = stringsFor()
        if (!open) return null
        const tunnelState = getTunnelState()
        const tunnelBusy = getTunnelBusy()

        const items = store.items()
        const chars = items.reduce((sum, item) => sum + item.md.length, 0)
        const groups = store.groupCount()
        const menu = store.state.menu

        const menuFor = (name, label, entries) => h(
          'span',
          { className: 'dcp-holder' },
          h(
            'button',
            {
              type: 'button',
              className: 'dcp-btn',
              'data-dcp-ui': '',
              'data-accent': name === 'copy' || name === 'link' ? '' : undefined,
              'aria-haspopup': 'true',
              'aria-expanded': menu === name,
              // Never disabled: an unclickable button cannot explain itself, so
              // an empty selection must still be able to say so.
              onClick: () => {
                if (groups === 0) {
                  store.notify(strings.empty)
                  return
                }
                store.setMenu(name)
                // The tunnel closes itself when its lifetime runs out, so the
                // link menu must re-read the host before showing its entries.
                if (name === 'link') {
                  void actions.refreshTunnel().then(() => store.notify(''))
                }
              },
            },
            label,
            h('span', { 'aria-hidden': 'true' }, '▾'),
          ),
          menu === name
            ? h(
              'span',
              { className: 'dcp-menu', role: 'menu' },
              entries.map((entry) => entry.switch
                ? h(
                  'div',
                  {
                    key: entry.id,
                    className: 'dcp-switch-row',
                    'data-dcp-ui': '',
                    title: entry.title,
                  },
                  h('span', null, entry.label),
                  h(
                    'button',
                    {
                      type: 'button',
                      role: 'switch',
                      className: 'dcp-switch',
                      'data-dcp-ui': '',
                      'data-on': entry.on ? '' : undefined,
                      'aria-checked': entry.on ? 'true' : 'false',
                      'aria-label': entry.label,
                      disabled: entry.busy === true,
                      // The menu stays open so the switch can show its new
                      // state instead of vanishing under the cursor.
                      onClick: () => { entry.run() },
                    },
                    h('span', { className: 'dcp-switch-knob', 'aria-hidden': 'true' }),
                  ),
                )
                : h(
                  'button',
                  {
                    key: entry.id,
                    type: 'button',
                    className: 'dcp-item',
                    role: 'menuitem',
                    'data-dcp-ui': '',
                    title: entry.title,
                    onClick: () => {
                      store.setMenu('')
                      entry.run()
                    },
                  },
                  entry.label,
                )),
            )
            : null,
        )

        const tree = h(
          'div',
          { className: 'dcp-layer', 'data-dcp-ui': '' },
          h(
            'div',
            { className: 'dcp-bar', 'data-dcp-ui': '' },
            h('span', { className: 'dcp-count' }, strings.selected(groups, chars)),
            h('button', {
              type: 'button', className: 'dcp-btn', 'data-dcp-ui': '',
              title: strings.allHint,
              onClick: () => actions.selectAllEverything(),
            }, strings.all),
            h('button', {
              type: 'button', className: 'dcp-btn', 'data-dcp-ui': '',
              onClick: () => store.clear(),
            }, strings.clear),
            h('span', { className: 'dcp-sep', 'aria-hidden': 'true' }),
            menuFor('copy', strings.copy, [
              { id: 'copy-md', label: strings.copyMd, run: () => actions.copy('md') },
              { id: 'copy-text', label: strings.copyText, run: () => actions.copy('text') },
            ]),
            // The switch is a peer of the link entries, not a replacement for
            // one: an open tunnel must never hide the way to publish through it.
            menuFor('link', strings.link, [
              { id: 'link-lan', label: strings.linkLan, title: strings.linkHint, run: () => actions.shareLink() },
              {
                id: 'link-public',
                label: strings.linkPublic,
                title: tunnelState.active ? tunnelState.url : strings.publicLinkHint,
                run: () => actions.sharePublicLink(),
              },
              {
                id: 'tunnel-switch',
                switch: true,
                label: strings.tunnelSwitch,
                title: tunnelState.active ? tunnelState.url : strings.tunnelSwitchHint,
                on: tunnelState.active,
                busy: tunnelBusy,
                run: () => actions.toggleTunnel(),
              },
            ]),
            menuFor('export', strings.export, [
              { id: 'export-md', label: strings.exportMd, run: () => actions.exportAs('md') },
              { id: 'export-html', label: strings.exportHtml, run: () => actions.exportAs('html') },
              { id: 'export-json', label: strings.exportJson, run: () => actions.exportAs('json') },
              { id: 'export-txt', label: strings.exportTxt, run: () => actions.exportAs('txt') },
            ]),
            menuFor('forward', strings.forward, [
              { id: 'forward-composer', label: strings.forwardComposer, run: () => actions.forward('composer') },
              { id: 'forward-new', label: strings.forwardNew, run: () => actions.forward('new') },
              { id: 'forward-copy', label: strings.forwardCopy, run: () => actions.forward('copy') },
            ]),
            h('span', { className: 'dcp-sep', 'aria-hidden': 'true' }),
            h('button', {
              type: 'button', className: 'dcp-btn', 'data-dcp-ui': '',
              onClick: () => store.exit(),
            }, strings.exit),
            store.state.notice === ''
              ? h('span', { className: 'dcp-hint' }, strings.hint)
              : h('span', { className: 'dcp-notice' }, store.state.notice),
          ),
        )
        return createPortal !== null ? createPortal(tree, document.body) : tree
      }

      return { EntryButton, ComposerBridge, Overlay, GeneralLoginLinkRow }

      /** General settings rows: the login link and the public origin. */
      function GeneralLoginLinkRow() {
        const strings = stringsFor()
        const [busy, setBusy] = React.useState(false)
        const [origin, setOrigin] = React.useState('')
        const [originSaved, setOriginSaved] = React.useState(null)
        React.useEffect(() => {
          let alive = true
          fetch('/api/chat-picker/origin')
            .then((response) => (response.ok ? response.json() : null))
            .then((payload) => {
              if (alive && payload && typeof payload.origin === 'string') setOrigin(payload.origin)
            })
            .catch(() => {})
          return () => { alive = false }
        }, [])
        const saveOrigin = async () => {
          setBusy(true)
          setOriginSaved(null)
          try {
            const response = await fetch('/api/chat-picker/origin', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ origin }),
            })
            setOriginSaved(response.ok ? 'saved' : 'failed')
          } catch {
            setOriginSaved('failed')
          }
          setBusy(false)
        }
        return h(
          React.Fragment,
          null,
          h(
            'div',
            { className: 'dcp-setting-row', 'data-dcp-ui': '' },
            h(
              'div',
              { className: 'dcp-setting-text' },
              h('div', { className: 'dcp-setting-title' }, strings.loginLink),
              h('div', { className: 'dcp-setting-desc' }, strings.loginLinkHint),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dcp-btn dcp-btn-accent',
                disabled: busy,
                onClick: (event) => {
                  event.preventDefault()
                  setBusy(true)
                  Promise.resolve(actions.copyLoginLink()).then(() => setBusy(false))
                },
              },
              busy ? '…' : strings.loginLink,
            ),
          ),
          h(
            'div',
            { className: 'dcp-setting-row', 'data-dcp-ui': '' },
            h(
              'div',
              { className: 'dcp-setting-text' },
              h('div', { className: 'dcp-setting-title' }, strings.publicOrigin),
              h('div', { className: 'dcp-setting-desc' }, strings.publicOriginHint),
              h('input', {
                type: 'text',
                className: 'dcp-setting-input',
                placeholder: 'http://100.110.151.103:3080',
                value: origin,
                spellCheck: false,
                onChange: (event) => {
                  setOrigin(event.target.value)
                  setOriginSaved(null)
                },
                onKeyDown: (event) => {
                  if (event.key === 'Enter') { event.preventDefault(); saveOrigin() }
                },
              }),
              originSaved === 'saved'
                ? h('div', { className: 'dcp-setting-saved' }, strings.originSaved)
                : originSaved === 'failed'
                  ? h('div', { className: 'dcp-setting-saved', 'data-failed': '' }, strings.originFailed)
                  : null,
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dcp-btn',
                disabled: busy,
                onClick: (event) => {
                  event.preventDefault()
                  saveOrigin()
                },
              },
              strings.originSave,
            ),
          ),
        )
      }
    }

    // ------------------------------------------------------------ plugin

    return {
      inject: ['slots', 'locale'],

      apply(ctx) {
        const store = createStore()
        let locale = detectLocale()

        const stringsFor = () => STRINGS[locale] || STRINGS.zh

        const documentTitle = () => {
          const heading = document.querySelector('[data-session-title], [data-chat-title]')
          const text = isElement(heading) ? (heading.textContent || '').trim() : ''
          if (text !== '') return text
          const title = (document.title || '').trim()
          return title === '' ? '' : title.replace(/\s*[-–—|]\s*DeepSeek.*$/i, '').trim()
        }

        const currentItems = () => {
          const items = store.items()
          if (items.length === 0) {
            store.notify(stringsFor().empty)
            return null
          }
          return items
        }

        const meta = () => ({ title: documentTitle(), sessionId: store.state.sessionId })

        const composerFace = { actions: null, sessionId: '' }
        let lastLoginLink = ''
        /** Live tunnel, mirrored from the host so the bar can offer to close it. */
        let tunnelState = { active: false, url: '', remainingMs: 0 }
        /** A tunnel start in flight; the switch disables itself meanwhile. */
        let tunnelBusy = false
        /** A history pull in flight; repeated 全选 clicks must not stack. */
        let historyBusy = false

        const actions = {
          setComposer(inputActions, sessionId) {
            composerFace.actions = inputActions
            composerFace.sessionId = sessionId
          },
          clearComposer(sessionId) {
            if (composerFace.sessionId === sessionId) {
              composerFace.actions = null
              composerFace.sessionId = ''
            }
          },
          async copy(format) {
            const items = currentItems()
            if (!items) return
            const strings = stringsFor()
            const text = format === 'md'
              ? buildMarkdown(items, meta(), strings)
              : buildPlain(items, meta(), strings)
            const ok = await writeClipboard(text)
            store.notify(ok ? strings.copied(text.length) : strings.copyFailed)
          },
          /**
           * Select every group, including history the transcript has not
           * loaded yet. Pages are pulled through the host's own control and
           * selected as they arrive, because virtualised rows unmount.
           */
          async selectAllEverything() {
            const strings = stringsFor()
            if (historyBusy) return
            historyBusy = true
            const anchor = firstVisibleRowKey()
            try {
              const edge = historyEdge()
              if (edge === null || edge.button.disabled) {
                // Nothing older exists: the fast path is already complete.
                store.selectAll()
                store.notify(strings.allSelected(store.groupCount(), false))
                return
              }
              let pages = 0
              const result = await loadAllHistory((count) => {
                pages = count
                // Select each page as it lands, before the virtualiser drops it.
                store.selectAll()
                store.notify(strings.loadingHistory(count))
              })
              store.selectAll()
              restoreRow(anchor)
              store.notify(strings.allSelected(store.groupCount(), !result.complete, pages))
            } catch (error) {
              console.warn('[chat-picker] select all failed', error)
              store.selectAll()
              store.notify(strings.historyFailed)
            } finally {
              historyBusy = false
            }
          },
          /** Store a snapshot on the host and copy the returned link. */
          async shareLink(options = {}) {
            const items = currentItems()
            if (!items) return
            const strings = stringsFor()
            const info = meta()
            const html = buildHtml(items, info, strings)
            const md = buildMarkdown(items, info, strings)
            // The desktop client's own origin is an internal loopback, so the
            // page origin is only meaningful in a browser session; a configured
            // public origin (Settings → General) wins there.
            let pageOrigin = ''
            if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
              pageOrigin = window.location.origin
            }
            const wantsPublic = options.public === true
            if (wantsPublic) store.notify(strings.publicLinkStarting)
            try {
              const response = await fetch('/api/chat-picker/share', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                  title: info.title || '',
                  html,
                  md,
                  origin: pageOrigin,
                  public: wantsPublic,
                }),
              })
              if (!response.ok) {
                store.notify(wantsPublic ? strings.publicLinkFailed : strings.linkFailed)
                return
              }
              const payload = await response.json()
              const url = typeof payload.url === 'string' ? payload.url : ''
              if (url === '') {
                store.notify(wantsPublic ? strings.publicLinkFailed : strings.linkFailed)
                return
              }
              lastLoginLink = typeof payload.loginLink === 'string' && payload.loginLink.includes('token=')
                ? payload.loginLink
                : ''
              // `arm` is set by the public flow: it already started the
              // clipboard write while the gesture was live, so do not repeat it.
              if (options.armClipboard === true) {
                store.notify(wantsPublic ? strings.publicLinkCopied(url, 30) : strings.linkCopied(url))
                return
              }
              const copied = await writeClipboard(url)
              if (wantsPublic) {
                store.notify(copied ? strings.publicLinkCopied(url, 30) : strings.publicLinkFailed)
              } else {
                store.notify(copied ? strings.linkCopied(url) : strings.linkFailed)
              }
            } catch (error) {
              console.warn('[chat-picker] share link failed', error)
              store.notify(wantsPublic ? strings.publicLinkFailed : strings.linkFailed)
            }
          },
          /** Open the public tunnel, then publish the selection through it. */
          async sharePublicLink() {
            const strings = stringsFor()
            // Capture the selection now: the tunnel takes tens of seconds, and
            // by then the user may have changed the selection or left the mode.
            const body = actions.publicShareBody()
            if (currentItems() === null) return
            // Starting a tunnel is the slow part, so a tunnel that is already
            // open leaves only a local POST between the click and the clipboard
            // write, which keeps the whole chain inside the browser's user-gesture
            // window — the reason this button used to need a second click.
            const warmed = tunnelState.active
            if (!warmed) store.notify(strings.publicLinkStarting)
            const publish = async () => {
              const share = await fetch('/api/chat-picker/share', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ public: true, ...body }),
              })
              if (!share.ok) throw new Error('snapshot failed')
              const shared = await share.json()
              // The host answers with the LAN origin when no tunnel is up, so a
              // non-public answer means the mirrored state had gone stale.
              return shared
            }
            const linkReady = (async () => {
              if (!tunnelState.active) await actions.startTunnel()
              let shared = await publish()
              if (shared.public !== true) {
                // The tunnel expired while the picker was open: open a new one
                // and publish again rather than handing out a LAN link.
                await actions.startTunnel()
                shared = await publish()
              }
              const url = typeof shared.url === 'string' ? shared.url : ''
              if (url === '' || shared.public !== true) throw new Error('no public url')
              if (typeof shared.loginLink === 'string' && shared.loginLink.includes('token=')) {
                lastLoginLink = shared.loginLink
              }
              return url
            })()
            let url = ''
            try {
              url = await linkReady
            } catch (error) {
              console.warn('[chat-picker] public tunnel failed', error)
            }
            if (url === '') {
              store.notify(strings.publicLinkFailed)
              return
            }
            const copied = await writeClipboard(url)
            // The notice always carries the URL, so a refused clipboard never
            // costs the user the link itself.
            store.notify(copied ? strings.publicLinkCopied(url, 30) : strings.publicLinkManual(url))
          },
          /** Start the tunnel and mirror its state. Throws when it will not start. */
          async startTunnel() {
            const response = await fetch('/api/chat-picker/tunnel', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({}),
            })
            const payload = await response.json().catch(() => null)
            if (!response.ok || !payload || payload.active !== true) {
              throw new Error('tunnel did not start')
            }
            tunnelState = {
              active: true,
              url: typeof payload.url === 'string' ? payload.url : '',
              remainingMs: typeof payload.remainingMs === 'number' ? payload.remainingMs : 0,
            }
            return tunnelState
          },
          /**
           * Re-read the host's tunnel state. The tunnel closes itself when its
           * lifetime runs out, so the mirrored copy can go stale while the
           * picker stays open; without this the menu would keep offering
           * "关闭隧道" for a tunnel that is already gone.
           */
          async refreshTunnel() {
            try {
              const response = await fetch('/api/chat-picker/tunnel')
              if (!response.ok) return
              const payload = await response.json()
              tunnelState = {
                active: payload.active === true,
                url: typeof payload.url === 'string' ? payload.url : '',
                remainingMs: typeof payload.remainingMs === 'number' ? payload.remainingMs : 0,
              }
            } catch (error) {
              console.warn('[chat-picker] tunnel refresh failed', error)
            }
          },
          /**
           * Detect the tunnel state when the picker opens. Opening the tunnel is
           * now an explicit choice made with the switch, so nothing is started
           * here — this only keeps the switch honest about a tunnel that is
           * already running, or that closed itself while the picker was closed.
           */
          async syncTunnel() {
            await actions.refreshTunnel()
            store.notify('')
          },
          /** Body of the snapshot POST for the current selection. */
          publicShareBody() {
            const items = currentItems() || []
            const strings = stringsFor()
            const info = meta()
            let pageOrigin = ''
            if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
              pageOrigin = window.location.origin
            }
            return {
              title: info.title || '',
              html: buildHtml(items, info, strings),
              md: buildMarkdown(items, info, strings),
              origin: pageOrigin,
            }
          },
          /** Close the public tunnel immediately. */
          async stopPublicLink() {
            const strings = stringsFor()
            try {
              const response = await fetch('/api/chat-picker/tunnel', { method: 'DELETE' })
              const payload = await response.json().catch(() => null)
              // Trust the host's answer over an optimistic local reset: a tunnel
              // that is already gone must not leave a stale "on" switch behind.
              tunnelState = {
                active: payload !== null && payload.active === true,
                url: payload !== null && typeof payload.url === 'string' ? payload.url : '',
                remainingMs: payload !== null && typeof payload.remainingMs === 'number' ? payload.remainingMs : 0,
              }
            } catch (error) {
              console.warn('[chat-picker] tunnel stop failed', error)
              tunnelState = { active: false, url: '', remainingMs: 0 }
            }
            store.notify(strings.publicLinkStopped)
          },
          /**
           * Flip the tunnel on or off from the menu switch. The menu stays open
           * so the switch can show the state it just moved to.
           */
          async toggleTunnel() {
            const strings = stringsFor()
            if (tunnelBusy) return
            tunnelBusy = true
            store.notify(tunnelState.active ? strings.tunnelClosing : strings.publicLinkStarting)
            try {
              if (tunnelState.active) {
                await actions.stopPublicLink()
              } else {
                await actions.startTunnel()
                store.notify(strings.tunnelOpened)
              }
            } catch (error) {
              console.warn('[chat-picker] tunnel toggle failed', error)
              // Trust the host over the local guess after a failure.
              await actions.refreshTunnel()
              store.notify(strings.publicLinkFailed)
            } finally {
              tunnelBusy = false
              // Re-render so the switch leaves its busy state.
              store.notify(store.state.notice)
            }
          },
          /** Copy the signed desktop login link (token included). */
          async copyLoginLink() {
            const strings = stringsFor()
            if (lastLoginLink === '') {
              // Mint one: the snapshot POST carries the current entry URL.
              try {
                const response = await fetch('/api/chat-picker/share', {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ title: '', html: '<!doctype html><meta charset="utf-8"><title>noop</title>', md: '' }),
                })
                if (response.ok) {
                  const payload = await response.json()
                  if (typeof payload.loginLink === 'string' && payload.loginLink.includes('token=')) lastLoginLink = payload.loginLink
                }
              } catch (error) {
                console.warn('[chat-picker] login link fetch failed', error)
              }
            }
            if (lastLoginLink === '') {
              store.notify(strings.loginLinkMissing)
              return
            }
            // The host announces its own bind origin (loopback on desktop), so a
            // link copied from the client is unreachable on another machine.
            // Rebase it onto the configured public origin, keeping the token.
            let link = lastLoginLink
            try {
              const origin = await fetch('/api/chat-picker/origin')
                .then((response) => (response.ok ? response.json() : null))
                .then((payload) => (payload && typeof payload.origin === 'string' ? payload.origin : ''))
              if (origin !== '') {
                const parsed = new URL(lastLoginLink)
                const base = new URL(origin)
                parsed.protocol = base.protocol
                parsed.host = base.host
                link = parsed.href
              }
            } catch (error) {
              console.warn('[chat-picker] public origin lookup failed', error)
            }
            const ok = await writeClipboard(link)
            store.notify(ok ? strings.loginLinkCopied : strings.loginLinkMissing)
          },
          exportAs(format) {
            const items = currentItems()
            if (!items) return
            const strings = stringsFor()
            const info = meta()
            const base = (info.title || strings.docTitle).replace(/[\\/:*?"<>|]+/g, '-').slice(0, 60)
            const name = `${base || 'conversation'}-${stamp()}`
            if (format === 'md') {
              store.notify(strings.saved(download(`${name}.md`, buildMarkdown(items, info, strings), 'text/markdown')))
              return
            }
            if (format === 'html') {
              store.notify(strings.saved(download(`${name}.html`, buildHtml(items, info, strings), 'text/html')))
              return
            }
            if (format === 'json') {
              store.notify(strings.saved(download(`${name}.json`, buildJson(items, info), 'application/json')))
              return
            }
            store.notify(strings.saved(download(`${name}.txt`, buildPlain(items, info, strings), 'text/plain')))
          },
          async forward(target) {
            const items = currentItems()
            if (!items) return
            const strings = stringsFor()
            const text = buildMarkdown(items, meta(), strings)

            if (target === 'copy') {
              const ok = await writeClipboard(text)
              store.notify(ok ? strings.copied(text.length) : strings.copyFailed)
              return
            }

            if (target === 'composer') {
              const face = composerFace.actions
              let inserted = false
              if (face) {
                try {
                  const span = typeof face.captureInsertion === 'function' ? face.captureInsertion() : undefined
                  if (typeof face.insertText === 'function' && face.insertText(text, span) === true) inserted = true
                } catch (error) {
                  console.warn('[chat-picker] composer insert failed', error)
                }
              }
              if (inserted) {
                store.notify(strings.forwarded)
                store.exit()
                return
              }
              const ok = await writeClipboard(text)
              store.notify(ok ? strings.forwardFailed : strings.copyFailed)
              return
            }

            // New session: there is no cross-session composer handle, so copy
            // first and tell the user to paste — the draft is theirs to send.
            const ok = await writeClipboard(text)
            const workspace = typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : ctx.uiWorkspace
            let opened = false
            if (workspace && typeof workspace.startSession === 'function') {
              try {
                workspace.startSession()
                opened = true
              } catch (error) {
                console.warn('[chat-picker] startSession failed', error)
              }
            }
            store.notify(ok ? strings.newSessionCopied : strings.copyFailed)
            if (opened) store.exit()
          },
        }

        const components = createComponents(store, stringsFor, actions, () => tunnelState, () => tunnelBusy)

        ctx.effect(() => {
          if (ctx.locale && typeof ctx.locale.getLocale === 'function') {
            const snapshot = ctx.locale.getLocale()
            if (snapshot && typeof snapshot.active === 'string' && snapshot.active !== '') {
              locale = String(snapshot.active).toLowerCase().startsWith('zh') ? 'zh' : 'en'
            }
          }
          return () => {}
        }, 'chat-picker: locale')

        ctx.effect(() => {
          const existing = document.getElementById(STYLE_ID)
          if (existing) existing.remove()
          const tag = document.createElement('style')
          tag.id = STYLE_ID
          tag.dataset.plugin = 'dsh-chat-picker'
          tag.textContent = CSS
          document.head.appendChild(tag)
          return () => tag.remove()
        }, 'chat-picker: styles')

        // Clicking a row toggles it; the capture phase keeps links and message
        // actions from firing while the picker is open.
        ctx.effect(() => {
          const onClick = (event) => {
            if (!store.state.open) return
            const target = event.target
            if (!target || target.nodeType !== 1 || typeof target.closest !== 'function') return
            if (target.closest('[data-dcp-ui]')) return
            const row = target.closest(ROW_SELECTOR)
            if (!row) return
            const resolved = store.resolveRow(row)
            if (resolved === null) return
            event.preventDefault()
            event.stopPropagation()
            store.toggle(resolved.key, resolved.side, event.shiftKey)
          }
          const onKeyDown = (event) => {
            if (!store.state.open) return
            if (event.key === 'Escape') {
              event.preventDefault()
              store.exit()
              return
            }
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
              const target = event.target
              const tag = target && typeof target.tagName === 'string' ? target.tagName : ''
              if (tag === 'INPUT' || tag === 'TEXTAREA') return
              event.preventDefault()
              store.selectAll()
            }
          }
          document.addEventListener('click', onClick, true)
          document.addEventListener('keydown', onKeyDown, true)
          return () => {
            document.removeEventListener('click', onClick, true)
            document.removeEventListener('keydown', onKeyDown, true)
          }
        }, 'chat-picker: transcript selection')

        // Tick boxes live inside their rows: one controller keeps them aligned
        // through Chat's own re-renders instead of measuring screen coordinates.
        const rowControls = createRowControls(store)
        ctx.effect(() => {
          const unsubscribe = store.subscribe(() => rowControls.schedule())
          const root = transcriptRoot()
          const observer = typeof MutationObserver === 'function' && root
            ? new MutationObserver((records) => {
              if (records.every((record) => rowControls.owns(record))) return
              rowControls.schedule()
            })
            : null
          if (observer && root) observer.observe(root, { childList: true, subtree: true })
          rowControls.schedule()
          return () => {
            unsubscribe()
            if (observer) observer.disconnect()
            rowControls.dispose()
          }
        }, 'chat-picker: row controls')

        ctx.slots.inject('conversation.session.header.utilities', () =>
          ctx.slots.register(
            { name: 'conversation.session.header.utilities', id: 'chat-picker-entry', order: 6 },
            components.EntryButton,
          ))

        // The login link lives in Settings → General, where a copy affordance
        // belongs; the desktop build ships no remote-connection section.
        ctx.slots.inject('settings.general.item', () =>
          ctx.slots.register(
            { name: 'settings.general.item', id: 'chat-picker-login-link', order: 80 },
            components.GeneralLoginLinkRow,
          ))

        ctx.slots.inject('conversation.composer.dock', () =>
          ctx.slots.register(
            { name: 'conversation.composer.dock', id: 'chat-picker-bridge', order: 70 },
            components.ComposerBridge,
          ))

        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register(
            { name: 'shell.overlay', id: 'chat-picker-bar', order: 45 },
            components.Overlay,
          ))

        // Debug handle: `__dshChatPicker.state()` in the console.
        if (typeof window !== 'undefined') {
          window.__dshChatPicker = {
            state: () => ({
              open: store.state.open,
              sessionId: store.state.sessionId,
              selected: store.items().length,
            groups: store.groupCount(),
              rows: collectRows().length,
              notice: store.state.notice,
            }),
            rows: () => collectRows().map((row) => ({ key: row.key, kind: row.kind, turn: row.turn })),
            /** Open a menu directly. The bar itself refuses to open one on an
             * empty selection, which the smoke test verifies separately. */
            menu: (name) => { store.setMenu(name) },
            /** Mirror a tunnel state, so the link menu can be inspected in
             * both of its shapes without opening a real tunnel. */
            tunnel: (state) => {
              tunnelState = {
                active: state !== null && typeof state === 'object' && state.active === true,
                url: state !== null && typeof state === 'object' && typeof state.url === 'string' ? state.url : '',
                remainingMs: state !== null && typeof state === 'object' && typeof state.remainingMs === 'number' ? state.remainingMs : 0,
              }
              return tunnelState
            },
            markdown: (element) => rowMarkdown(element),
            plain: (element) => rowPlain(element),
            items: () => store.items(),
            groupList: () => collectGroups().map((group) => ({
              key: group.key,
              turn: group.turn,
              question: group.question.length,
              answer: group.answer.length,
            })),
            toggleSide: (map, key, turn, side, siblingExists, capture) => toggleSide(map, key, turn, side, siblingExists, capture),
            mergeGroups: (groups) => mergeGroups(groups),
            format: (kind) => {
              const items = store.items()
              const strings = stringsFor()
              const info = { title: documentTitle(), sessionId: store.state.sessionId }
              if (kind === 'plain') return buildPlain(items, info, strings)
              if (kind === 'html') return buildHtml(items, info, strings)
              if (kind === 'json') return buildJson(items, info)
              return buildMarkdown(items, info, strings)
            },
          }
        }
      },
    }
  },
})
