/**
 * Temporary public tunnel for shared snapshots.
 *
 * Why this exists: the DSH web server binds loopback, so share links are only
 * reachable over the same Tailscale/LAN. External cloud services (ima, other
 * agents) cannot open those. This module publishes ONLY the snapshot prefix
 * through a short-lived tunnel.
 *
 * Transport: cloudflared's quick tunnel when its binary is available, otherwise
 * localhost.run over the SSH client the operating system already ships — so the
 * feature works with nothing downloaded at all. The `--output json` flag makes
 * the service emit one CloudEvent per line, and the
 * `run.localhost.tunnel.registered` event carries the assigned hostname in
 * `subject`. Parsing that JSON is far more robust than scraping the human
 * banner, which goes to a TTY with escape sequences.
 *
 * The security model matters more than the convenience: the tunnel must never
 * point at the DSH port. Instead a dedicated local proxy listens on a random
 * loopback port and answers exactly one route family —
 *
 *   GET /share/chat-picker/<token>            self-contained HTML
 *   GET /share/chat-picker/<token>?format=md  Markdown
 *
 * Every other path, method, and token shape is refused without touching the
 * DSH web server. So the GUI, the login page, the pairing exchange and the API
 * surface are unreachable through the public URL. The snapshot token itself is
 * the only credential, unchanged from the LAN case.
 */

import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { encodeBody } from './encoding.js'
import { cloudflaredName, resolveSsh } from './paths.js'

/** Share prefix; the proxy serves this and nothing else. */
const SHARE_PREFIX = '/share/chat-picker'
/** Same token rule as the host route. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{6,64}$/
/** Optional key; localhost.run grants a free domain with or without one. */
const KEY = path.join(os.homedir(), '.ssh', 'id_ed25519')
/** cloudflared prints its quick-tunnel hostname in this shape. */
const CLOUDFLARE_HOST_PATTERN = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i
/** Registration may take a while when the free tier is busy. */
const START_TIMEOUT_MS = 90_000
/** Tunnels self-close so a forgotten tab cannot leave a hole open. */
const DEFAULT_LIFETIME_MS = 30 * 60_000
/** Hard ceiling regardless of what the client asks for. */
const MAX_LIFETIME_MS = 2 * 60 * 60_000

/** Cached verdicts, keyed on the binary identity, so a completed download or a
 * replaced binary changes the answer without a DSH restart. */
const cloudflaredVerdicts = new Map()

/**
 * Probe cloudflared once per binary version and remember the answer.
 * @param {string} binary
 * @returns {Promise<boolean>}
 */
function cloudflaredUsable(binary) {
  let key = 'absent'
  if (existsSync(binary)) {
    try {
      const info = statSync(binary)
      key = `${binary}:${info.size}:${info.mtimeMs}`
    } catch {
      key = `${binary}:unreadable`
    }
  }
  const cached = cloudflaredVerdicts.get(key)
  if (cached !== undefined) return cached
  const verdict = new Promise((resolve) => {
    if (key.endsWith('absent') || key.endsWith('unreadable')) {
      resolve(false)
      return
    }
    let settled = false
    const finish = (usable) => {
      if (settled) return
      settled = true
      resolve(usable)
    }
    try {
      const child = spawn(binary, ['--version'], { windowsHide: true })
      const timer = setTimeout(() => {
        try { child.kill() } catch { /* already gone */ }
        finish(false)
      }, 10_000)
      timer.unref?.()
      child.on('error', () => { clearTimeout(timer); finish(false) })
      child.on('exit', (code) => { clearTimeout(timer); finish(code === 0) })
    } catch {
      finish(false)
    }
  })
  cloudflaredVerdicts.set(key, verdict)
  return verdict
}

/**
 * One live tunnel: a loopback proxy plus the ssh child.
 *
 * The proxy is the part that makes this safe. ssh forwards the proxy port,
 * never the DSH port, so the exposure surface is exactly the routes below.
 */
export class Tunnel {
  /**
   * @param {{ shareDir: string, toolDir: string }} options
   *   where snapshots are read from and where an optional cloudflared binary
   *   may live. Both come from the host's configuration, never from a constant
   *   baked into this file.
   */
  constructor(options) {
    /** Snapshot directory; read-only from the proxy's point of view. */
    this.shareDir = options.shareDir
    /** Directory holding an optional cloudflared binary. */
    this.toolDir = options.toolDir
    /** @type {import('node:http').Server | null} */
    this.proxy = null
    /** @type {import('node:child_process').ChildProcess | null} */
    this.child = null
    /** Public https origin once the service assigns a hostname. */
    this.publicOrigin = ''
    /** Which transport produced it: 'cloudflared' or 'ssh'. */
    this.backend = ''
    /** Proxy port, loopback only. */
    this.port = 0
    /** Epoch ms when the tunnel must be torn down. */
    this.expiresAt = 0
    /** Timer enforcing the deadline. */
    this.timer = null
    /** Settle hooks for an in-flight start(), cleared once it resolves. */
    this.pending = null
    /** Collected child output, for diagnostics only. */
    this.log = ''
  }

  /** Whether a tunnel is currently usable. */
  get active() {
    return this.publicOrigin !== '' && this.child !== null && this.child.exitCode === null
  }

  /** Remaining lifetime in ms, floored at zero. */
  get remainingMs() {
    return Math.max(0, this.expiresAt - Date.now())
  }

  /** The cloudflared binary this machine would use, if any. */
  get cloudflaredBinary() {
    return path.join(this.toolDir, cloudflaredName())
  }

  /**
   * Publish a public URL. Idempotent while active: returns the existing tunnel.
   * @param {{ lifetimeMs?: number }} [options]
   * @returns {Promise<{ url: string, expiresAt: number, remainingMs: number }>}
   */
  async start(options = {}) {
    if (this.active) {
      return { url: this.publicOrigin, expiresAt: this.expiresAt, remainingMs: this.remainingMs }
    }
    const hasCloudflared = await cloudflaredUsable(this.cloudflaredBinary)
    const ssh = resolveSsh()
    // On POSIX the bare name is resolved through PATH by spawn itself, so it
    // must not be probed with existsSync.
    const hasSsh = process.platform === 'win32' ? existsSync(ssh) : ssh !== ''
    if (!hasCloudflared && !hasSsh) {
      throw new Error('neither cloudflared nor ssh is available on this machine')
    }
    const lifetime = Math.min(
      Math.max(Number(options.lifetimeMs) || DEFAULT_LIFETIME_MS, 60_000),
      MAX_LIFETIME_MS,
    )
    await this.#listenProxy()
    // cloudflared first: its free tier is not rate-shaped, so a large snapshot
    // moves far faster. localhost.run stays as the fallback that needs no
    // download at all.
    let lastError = null
    for (const backend of hasCloudflared ? ['cloudflared', 'ssh'] : ['ssh']) {
      if (backend === 'ssh' && !hasSsh) continue
      try {
        this.backend = backend
        this.publicOrigin = backend === 'cloudflared'
          ? await this.#spawnCloudflared()
          : await this.#spawnSsh()
        this.expiresAt = Date.now() + lifetime
        this.timer = setTimeout(() => { void this.stop() }, lifetime)
        this.timer.unref?.()
        return { url: this.publicOrigin, expiresAt: this.expiresAt, remainingMs: this.remainingMs }
      } catch (error) {
        lastError = error
        // The failed child must be gone before the next backend starts, or its
        // port forward would linger and keep answering on the old origin.
        const child = this.child
        this.child = null
        if (child !== null && child.exitCode === null) {
          try { child.kill() } catch { /* already gone */ }
        }
      }
    }
    await this.stop()
    throw lastError ?? new Error('no tunnel backend could be started')
  }

  /** Tear everything down. Safe to call twice. */
  async stop() {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
    const child = this.child
    this.child = null
    this.publicOrigin = ''
    this.backend = ''
    this.expiresAt = 0
    if (child !== null && child.exitCode === null) {
      try { child.kill() } catch { /* already gone */ }
    }
    const proxy = this.proxy
    this.proxy = null
    this.port = 0
    if (proxy !== null) {
      await new Promise((resolve) => { proxy.close(() => resolve()) })
    }
  }

  /**
   * Bind the snapshot-only proxy on an ephemeral loopback port.
   * @returns {Promise<void>}
   */
  #listenProxy() {
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => {
        // One route family only. Anything else never reaches the DSH server.
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.writeHead(405, { allow: 'GET, HEAD', 'cache-control': 'no-store' })
          res.end()
          return
        }
        let target
        try {
          target = new URL(req.url ?? '/', 'http://localhost')
        } catch {
          res.writeHead(400, { 'cache-control': 'no-store' })
          res.end()
          return
        }
        if (!target.pathname.startsWith(`${SHARE_PREFIX}/`)) {
          res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
          res.end('not found')
          return
        }
        const token = target.pathname.slice(SHARE_PREFIX.length + 1)
        if (!TOKEN_PATTERN.test(token)) {
          res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
          res.end('not found')
          return
        }
        let record
        try {
          record = JSON.parse(readFileSync(path.join(this.shareDir, `${token}.json`), 'utf8'))
        } catch {
          res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
          res.end('not found')
          return
        }
        const format = target.searchParams.get('format')
        const source = format === 'md' ? record.md : record.html
        const { body, encoding, length } = encodeBody(source, req.headers['accept-encoding'])
        const headers = {
          'content-type': format === 'md'
            ? 'text/markdown; charset=utf-8'
            : 'text/html; charset=utf-8',
          // An explicit length lets a client detect a stream that died halfway
          // instead of accepting truncated content under a 200 status.
          'content-length': String(length),
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          vary: 'accept-encoding',
        }
        if (encoding !== '') headers['content-encoding'] = encoding
        if (format !== 'md') {
          // The snapshot is self-contained; no remote resource should ever load.
          headers['content-security-policy'] = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
        }
        res.writeHead(200, headers)
        res.end(req.method === 'HEAD' ? undefined : body)
      })
      server.on('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        if (address === null || typeof address === 'string') {
          server.close()
          reject(new Error('could not bind the snapshot proxy'))
          return
        }
        this.proxy = server
        this.port = address.port
        resolve()
      })
    })
  }

  /**
   * Launch ssh against the proxy and resolve with the public origin.
   * @returns {Promise<string>}
   */
  #spawnSsh() {
    return new Promise((resolve, reject) => {
      const args = [
        // A key gives a longer-lived domain; without one the free tier still works.
        ...(existsSync(KEY) ? ['-i', KEY] : []),
        '-o', 'StrictHostKeyChecking=accept-new',
        '-o', `UserKnownHostsFile=${path.join(os.homedir(), '.ssh', 'known_hosts')}`,
        '-o', 'BatchMode=yes',
        '-o', 'ConnectTimeout=20',
        '-o', 'ServerAliveInterval=30',
        '-o', 'ExitOnForwardFailure=yes',
        // The forward target is the proxy port — never the DSH port.
        '-R', `80:127.0.0.1:${this.port}`,
        'localhost.run',
        '--', '--output', 'json',
      ]
      const child = spawn(resolveSsh(), args, { windowsHide: true })
      this.child = child
      this.log = ''

      const timer = setTimeout(() => {
        this.pending = null
        reject(new Error('localhost.run did not report a public URL in time'))
      }, START_TIMEOUT_MS)
      timer.unref?.()

      this.pending = {
        resolve: (origin) => {
          clearTimeout(timer)
          this.pending = null
          resolve(origin)
        },
        reject: (error) => {
          clearTimeout(timer)
          this.pending = null
          reject(error)
        },
      }

      const onOutput = (chunk) => {
        this.log += String(chunk)
        // One CloudEvent per line; only the registration event names a host.
        for (const line of this.log.split('\n')) {
          const trimmed = line.trim()
          if (!trimmed.startsWith('{') || this.pending === null) continue
          let event
          try {
            event = JSON.parse(trimmed)
          } catch {
            continue
          }
          if (event?.type !== 'run.localhost.tunnel.registered') continue
          const subject = typeof event.subject === 'string' ? event.subject : ''
          if (subject === '' || !/^[a-z0-9.-]+\.lhr\.life$/i.test(subject)) continue
          this.pending.resolve(`https://${subject}`)
          return
        }
      }
      child.stdout?.on('data', onOutput)
      child.stderr?.on('data', onOutput)
      child.on('error', (error) => {
        if (this.pending !== null) this.pending.reject(error)
      })
      child.on('exit', (code) => {
        if (this.pending !== null) {
          this.pending.reject(new Error(`ssh exited with code ${code}: ${this.log.slice(-400)}`))
        }
      })
    })
  }

  /**
   * Launch cloudflared's quick tunnel against the proxy and resolve with the
   * public origin. Quick tunnels need no account and no configuration file.
   * @returns {Promise<string>}
   */
  #spawnCloudflared() {
    return new Promise((resolve, reject) => {
      const child = spawn(this.cloudflaredBinary, [
        'tunnel',
        // A surprise upgrade would stall the tunnel right when it is wanted.
        '--no-autoupdate',
        // The URL is the proxy port — never the DSH port.
        '--url',
        `http://127.0.0.1:${this.port}`,
      ], { windowsHide: true })
      this.child = child
      this.log = ''

      const timer = setTimeout(() => {
        this.pending = null
        reject(new Error('cloudflared did not report a public URL in time'))
      }, START_TIMEOUT_MS)
      timer.unref?.()

      this.pending = {
        resolve: (origin) => {
          clearTimeout(timer)
          this.pending = null
          resolve(origin)
        },
        reject: (error) => {
          clearTimeout(timer)
          this.pending = null
          reject(error)
        },
      }

      const onOutput = (chunk) => {
        this.log += String(chunk)
        const match = CLOUDFLARE_HOST_PATTERN.exec(this.log)
        if (match !== null && this.pending !== null) {
          this.pending.resolve(`https://${match[0].slice('https://'.length)}`)
        }
      }
      child.stdout?.on('data', onOutput)
      child.stderr?.on('data', onOutput)
      child.on('error', (error) => {
        if (this.pending !== null) this.pending.reject(error)
      })
      child.on('exit', (code) => {
        if (this.pending !== null) {
          this.pending.reject(new Error(`cloudflared exited with code ${code}: ${this.log.slice(-400)}`))
        }
      })
    })
  }
}

/**
 * Build the one tunnel the plugin uses. The host owns it so its lifetime ends
 * with the plugin fiber; a second instance would only fight it for the port.
 * @param {{ shareDir: string, toolDir: string }} options
 * @returns {Tunnel}
 */
export function createTunnel(options) {
  return new Tunnel(options)
}
