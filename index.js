/**
 * Host half of dsh-chat-picker.
 *
 * One feature lives here: a minimal local paste service behind "生成链接".
 *
 *   POST /api/chat-picker/share      { title, html, md } -> { url }
 *   GET  /share/chat-picker/<token>  the stored snapshot as a self-contained
 *                                    page (…?format=md serves the Markdown)
 *
 * The token is the capability: no listing, no write-back, a fixed directory
 * resolved from configuration, bounded body, filename derived only from a
 * validated token. The web server listens on loopback, so links open on this
 * machine or through the plugin's own tunnel.
 */

import { randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createTunnel } from './tunnel.js'
import { encodeBody } from './encoding.js'
import { resolveShareDir, resolveToolDir } from './paths.js'

/** Where the browser posts a snapshot. */
const SHARE_API = '/api/chat-picker/share'
/** Where the browser reads/writes the configured public origin. */
const SHARE_ORIGIN_API = '/api/chat-picker/origin'
/** Where the browser starts/stops/reads the temporary public tunnel. */
const TUNNEL_API = '/api/chat-picker/tunnel'
/** Link prefix recipients open; token appended verbatim. */
const SHARE_PREFIX = '/share/chat-picker'
/** A snapshot of this size already means something went wrong. */
const MAX_BODY_BYTES = 8_000_000
/** Keep the folder bounded: oldest snapshots go first. */
const MAX_SNAPSHOTS = 200
/** Tokens are base64url only; anything else is refused before touching disk. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{6,64}$/
/** The signed entry URL captured from webserver/entry-url (desktop has no
 * remote-connection settings section, so this plugin surfaces it instead). */
let LOGIN_LINK = null
/** Client-configured public origin (Settings → General). Empty = derive from
 * the request; set = always prefix share links with this. */
let PUBLIC_ORIGIN = ''

/**
 * Prune the snapshot directory to its cap.
 * @param {string} shareDir
 */
function pruneSnapshots(shareDir) {
  try {
    const entries = readdirSync(shareDir).filter((name) => name.endsWith('.json'))
    if (entries.length <= MAX_SNAPSHOTS) return
    const dated = entries.map((name) => {
      const full = path.join(shareDir, name)
      return { name, full, at: statSync(full).mtimeMs }
    }).sort((left, right) => left.at - right.at)
    for (const entry of dated.slice(0, dated.length - MAX_SNAPSHOTS)) {
      try { unlinkSync(entry.full) } catch { /* already gone */ }
    }
  } catch (error) {
    console.warn('[chat-picker] snapshot prune failed', error)
  }
}

/** Best effort base URL for share links, in priority order:
 * 1. the client-configured public origin (Settings → General → 对外地址),
 *    so the desktop client — whose own origin is an internal loopback — can
 *    emit links recipients can actually open;
 * 2. the payload origin (the browser page's own location), correct for
 *    browser sessions on any address;
 * 3. the request Host header; 4. the server's bind origin. */
function originOf(webServer, req, payloadOrigin, configOrigin) {
  if (typeof configOrigin === 'string' && configOrigin.trim() !== '') {
    try {
      const parsed = new URL(configOrigin.trim())
      if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.host !== '') {
        return parsed.origin
      }
    } catch { /* malformed config value; fall through */ }
  }
  if (typeof payloadOrigin === 'string') {
    try {
      const parsed = new URL(payloadOrigin)
      if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.host !== '') {
        return parsed.origin
      }
    } catch { /* malformed payload origin; try the Host header */ }
  }
  const host = req && req.headers && typeof req.headers.host === 'string' ? req.headers.host : ''
  if (host !== '') {
    const protocol = webServer && webServer.protocol ? webServer.protocol : 'http:'
    return `${protocol}//${host}`
  }
  try {
    if (webServer && typeof webServer.getOrigin === 'function') {
      const origin = webServer.getOrigin()
      if (typeof origin === 'string' && origin !== '') return origin.replace(/\/+$/, '')
      if (origin && typeof origin.url === 'string' && origin.url !== '') return origin.url.replace(/\/+$/, '')
    }
  } catch { /* fall through to the default */ }
  return 'http://127.0.0.1'
}

/**
 * Bundle configuration. Both fields are optional; without them the plugin
 * stores everything under the Harness home.
 * @typedef {{ shareDir?: string, toolDir?: string }} ChatPickerConfig
 */

/**
 * Validate one row config without pulling in a schema library: a wrong value
 * must fail the activation loudly rather than silently store snapshots in a
 * surprising place.
 * @param {unknown} config
 * @returns {ChatPickerConfig}
 */
function readConfig(config) {
  if (config === null || config === undefined) return {}
  if (typeof config !== 'object' || Array.isArray(config)) {
    throw new TypeError('chat-picker: config must be an object')
  }
  /** @type {ChatPickerConfig} */
  const result = {}
  for (const key of ['shareDir', 'toolDir']) {
    const value = /** @type {Record<string, unknown>} */ (config)[key]
    if (value === undefined || value === null) continue
    if (typeof value !== 'string' || value.trim() === '') {
      throw new TypeError(`chat-picker: config.${key} must be a non-empty path string`)
    }
    result[key] = value.trim()
  }
  return result
}

/** Wait for the Web server before applying. Without this declaration `apply`
 * runs before the `webServer` service exists, `ctx.get('webServer')` yields
 * undefined, and every route plus the entry-url listener silently never
 * registers — which is exactly what broke this plugin on every cold boot
 * while hot reloads kept working. */
export const inject = ['webServer']

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {ChatPickerConfig} [config]
 */
export function apply(ctx, config) {
  const webServer = ctx.webServer
  if (!webServer || typeof webServer.register !== 'function') return

  const settings = readConfig(config)
  const shareDir = resolveShareDir(settings)
  const toolDir = resolveToolDir(settings)
  const tunnel = createTunnel({ shareDir, toolDir })

  // Desktop lacks the remote-connection settings section (its client half
  // returns early), so capture the signed entry URL here and hand it to the
  // browser half through the snapshot response. The emit is a synchronous
  // waterfall, so a listener registered after the token plugin's still runs
  // whenever anyone re-emits; the browser therefore triggers a fresh emit by
  // reloading the page (WebApp emits once per root application, which happens
  // on every page load).
  // Plain 2-arg on(): exactly the form the token plugin itself uses for this
  // event (its own listener hears webApp's emit on cold boot). Announce fires
  // once after loader.await(), i.e. after every plugin's apply has run, so a
  // listener registered during apply is in place in time.
  ctx.on('webserver/entry-url', (baseUrl, entries) => {
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (typeof entry?.url !== 'string' || !entry.url.includes('token=')) continue
      LOGIN_LINK = entry.url
      return
    }
  })

  // Persisted public origin: the payload routes both read and write it, and
  // the browser half keeps its copy in localStorage so the input persists.
  const publicOriginFile = path.join(shareDir, 'public-origin.txt')
  try {
    const stored = readFileSync(publicOriginFile, 'utf8').trim()
    if (stored !== '') PUBLIC_ORIGIN = stored
  } catch { /* first run: no value yet */ }
  try {
    ctx.effect(() => webServer.register({
      kind: 'exact',
      path: SHARE_ORIGIN_API,
      auth: 'anonymous',
      handler: (req, res) => {
        if (req.method === 'GET') {
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          res.end(JSON.stringify({ origin: PUBLIC_ORIGIN }))
          return
        }
        if (req.method !== 'POST') {
          res.writeHead(405, { allow: 'GET, POST' })
          res.end()
          return
        }
        let size = 0
        const chunks = []
        req.on('data', (chunk) => {
          size += chunk.length
          if (size > 2000) req.destroy()
          else chunks.push(chunk)
        })
        req.on('end', () => {
          let parsed
          try {
            parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          } catch {
            res.writeHead(400, { 'content-type': 'text/plain', 'cache-control': 'no-store' })
            res.end('bad json')
            return
          }
          const origin = typeof parsed.origin === 'string' ? parsed.origin.trim() : ''
          if (origin !== '') {
            try {
              const parsedUrl = new URL(origin)
              if ((parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') || parsedUrl.host === '') {
                throw new Error('not an http(s) URL')
              }
            } catch {
              res.writeHead(400, { 'content-type': 'text/plain', 'cache-control': 'no-store' })
              res.end('origin must be an http(s) URL')
              return
            }
          }
          PUBLIC_ORIGIN = origin
          try {
            if (origin === '') unlinkSync(publicOriginFile)
            else writeFileSync(publicOriginFile, origin)
          } catch (error) {
            console.warn('[chat-picker] public origin persist failed', error)
          }
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          res.end(JSON.stringify({ origin: PUBLIC_ORIGIN }))
        })
      },
    }), 'chat-picker: public origin route')
  } catch (error) {
    console.warn('[chat-picker] public origin route unavailable', error)
  }

  // Temporary public tunnel control. GET reports state, POST starts, DELETE
  // stops. Starting is the only slow call (registration with the tunnel
  // service can take tens of seconds), so the route answers asynchronously.
  try {
    ctx.effect(() => webServer.register({
      kind: 'exact',
      path: TUNNEL_API,
      auth: 'anonymous',
      handler: (req, res) => {
        const state = () => ({
          active: tunnel.active,
          url: tunnel.publicOrigin,
          backend: tunnel.backend,
          expiresAt: tunnel.expiresAt,
          remainingMs: tunnel.remainingMs,
        })
        if (req.method === 'GET') {
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          res.end(JSON.stringify(state()))
          return
        }
        if (req.method === 'DELETE') {
          void tunnel.stop().then(() => {
            res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
            res.end(JSON.stringify(state()))
          })
          return
        }
        if (req.method !== 'POST') {
          res.writeHead(405, { allow: 'GET, POST, DELETE' })
          res.end()
          return
        }
        let size = 0
        const chunks = []
        req.on('data', (chunk) => {
          size += chunk.length
          if (size > 2000) req.destroy()
          else chunks.push(chunk)
        })
        req.on('end', () => {
          let parsed = {}
          try {
            const text = Buffer.concat(chunks).toString('utf8')
            parsed = text === '' ? {} : JSON.parse(text)
          } catch {
            res.writeHead(400, { 'content-type': 'text/plain', 'cache-control': 'no-store' })
            res.end('bad json')
            return
          }
          void tunnel.start({ lifetimeMs: parsed.lifetimeMs }).then(
            () => {
              res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
              res.end(JSON.stringify(state()))
            },
            (error) => {
              res.writeHead(502, { 'content-type': 'application/json', 'cache-control': 'no-store' })
              res.end(JSON.stringify({ ...state(), error: error instanceof Error ? error.message : String(error) }))
            },
          )
        })
      },
    }), 'chat-picker: tunnel route')
  } catch (error) {
    console.warn('[chat-picker] tunnel route unavailable', error)
  }

  // A running tunnel must not outlive the plugin fiber: reload, disable, or
  // shutdown all have to close the public hole.
  ctx.effect(() => () => { void tunnel.stop() }, 'chat-picker: tunnel teardown')

  try {
    ctx.effect(() => {
      mkdirSync(shareDir, { recursive: true })

      const create = webServer.register({
        kind: 'exact',
        path: SHARE_API,
        auth: 'anonymous',
        handler: (req, res) => {
          if (req.method !== 'POST') {
            res.writeHead(405, { allow: 'POST' })
            res.end()
            return
          }
          let size = 0
          const chunks = []
          req.on('data', (chunk) => {
            size += chunk.length
            if (size > MAX_BODY_BYTES) req.destroy()
            else chunks.push(chunk)
          })
          req.on('end', () => {
            let payload
            try {
              payload = JSON.parse(Buffer.concat(chunks).toString('utf8'))
            } catch {
              res.writeHead(400, { 'content-type': 'text/plain', 'cache-control': 'no-store' })
              res.end('bad json')
              return
            }
            const html = typeof payload.html === 'string' ? payload.html : ''
            const md = typeof payload.md === 'string' ? payload.md : ''
            if (html === '' && md === '') {
              res.writeHead(400, { 'content-type': 'text/plain', 'cache-control': 'no-store' })
              res.end('empty snapshot')
              return
            }
            const token = randomBytes(9).toString('base64url')
            const record = {
              token,
              title: typeof payload.title === 'string' ? payload.title.slice(0, 200) : '',
              createdAt: new Date().toISOString(),
              html,
              md,
            }
            try {
              writeFileSync(path.join(shareDir, `${token}.json`), JSON.stringify(record))
            } catch (error) {
              console.warn('[chat-picker] snapshot write failed', error)
              res.writeHead(500, { 'content-type': 'text/plain', 'cache-control': 'no-store' })
              res.end('storage failed')
              return
            }
            pruneSnapshots(shareDir)
            // `public: true` asks for a link an outside service can open, so a
            // live tunnel's origin wins over the LAN/loopback origin.
            const wantsPublic = payload.public === true && tunnel.active
            const base = wantsPublic
              ? tunnel.publicOrigin
              : originOf(webServer, req, payload.origin, PUBLIC_ORIGIN)
            res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
            res.end(JSON.stringify({
              url: `${base}${SHARE_PREFIX}/${token}`,
              public: wantsPublic,
              loginLink: LOGIN_LINK,
            }))
          })
        },
      })

      const serve = webServer.register({
        kind: 'prefix',
        path: SHARE_PREFIX,
        auth: 'anonymous',
        resource: (request) => {
          const pathname = new URL(request.url).pathname
          const token = pathname.slice(SHARE_PREFIX.length + 1)
          if (!TOKEN_PATTERN.test(token)) {
            return new Response('not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } })
          }
          let record
          try {
            record = JSON.parse(readFileSync(path.join(shareDir, `${token}.json`), 'utf8'))
          } catch {
            return new Response('not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } })
          }
          const format = new URL(request.url).searchParams.get('format')
          const { body, encoding, length } = encodeBody(
            format === 'md' ? record.md : record.html,
            request.headers,
          )
          const headers = {
            'content-type': format === 'md'
              ? 'text/markdown; charset=utf-8'
              : 'text/html; charset=utf-8',
            // Explicit length: a client must be able to tell a complete body
            // from a stream that died halfway.
            'content-length': String(length),
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            vary: 'accept-encoding',
          }
          if (encoding !== '') headers['content-encoding'] = encoding
          return new Response(body, { headers })
        },
      })

      return () => { create(); serve() }
    }, 'chat-picker: share routes')
  } catch (error) {
    console.warn('[chat-picker] share routes unavailable', error)
  }
}
