/**
 * Where this plugin keeps its data.
 *
 * Nothing here may assume a developer's machine. Snapshots and the optional
 * cloudflared binary live under the Harness home so every install gets its own
 * directory, with three override layers for people who need something else:
 *
 *   1. the bundle row's `config` (`shareDir` / `toolDir`) — highest precedence;
 *   2. `DSH_CHAT_PICKER_DIR` / `DSH_CHAT_PICKER_TOOLS_DIR`;
 *   3. `$DSH_HOME/chat-picker/...`, falling back to `~/.dsh` when unset.
 */

import os from 'node:os'
import path from 'node:path'

/** Environment variable the Harness itself uses for its home directory. */
const DSH_HOME_ENV = 'DSH_HOME'

/**
 * Resolve the Harness home the way DSH does: an explicit value, then
 * `$DSH_HOME`, then `~/.dsh`. A blank override counts as unset so it can never
 * resolve to the current working directory.
 * @param {string | undefined} configured
 * @param {Record<string, string | undefined>} [env]
 * @returns {string}
 */
export function resolveDshHome(configured, env = process.env) {
  for (const candidate of [configured, env[DSH_HOME_ENV]]) {
    if (typeof candidate === 'string' && candidate.trim() !== '') {
      return path.resolve(candidate.trim())
    }
  }
  return path.join(os.homedir(), '.dsh')
}

/**
 * Read one optional directory override.
 * @param {string | undefined} configured
 * @param {string} variable
 * @param {Record<string, string | undefined>} [env]
 * @returns {string | null}
 */
function override(configured, variable, env = process.env) {
  for (const candidate of [configured, env[variable]]) {
    if (typeof candidate === 'string' && candidate.trim() !== '') {
      return path.resolve(candidate.trim())
    }
  }
  return null
}

/**
 * Directory holding the stored snapshots and the public-origin setting.
 * @param {{ shareDir?: string }} [config]
 * @param {Record<string, string | undefined>} [env]
 * @returns {string}
 */
export function resolveShareDir(config = {}, env = process.env) {
  return override(config.shareDir, 'DSH_CHAT_PICKER_DIR', env)
    ?? path.join(resolveDshHome(undefined, env), 'chat-picker', 'shares')
}

/**
 * Directory holding the optional cloudflared binary.
 * @param {{ toolDir?: string }} [config]
 * @param {Record<string, string | undefined>} [env]
 * @returns {string}
 */
export function resolveToolDir(config = {}, env = process.env) {
  return override(config.toolDir, 'DSH_CHAT_PICKER_TOOLS_DIR', env)
    ?? path.join(resolveDshHome(undefined, env), 'chat-picker', 'tools')
}

/**
 * The OpenSSH client to use, or `null` when this machine has none.
 *
 * Windows ships one under System32; elsewhere `ssh` is resolved through PATH by
 * the spawn call itself, so the bare name is the right answer.
 * @param {Record<string, string | undefined>} [env]
 * @returns {string | null}
 */
export function resolveSsh(env = process.env) {
  if (process.platform === 'win32') {
    const root = env.SystemRoot ?? 'C:\\Windows'
    return path.join(root, 'System32', 'OpenSSH', 'ssh.exe')
  }
  return 'ssh'
}

/** The cloudflared executable name for this platform. */
export function cloudflaredName() {
  return process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared'
}
