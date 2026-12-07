/**
 * Snapshot body encoding.
 *
 * Snapshots are mostly markup and inline CSS, so they compress extremely well:
 * a 140 KB snapshot drops to roughly 25 KB. That matters far more over a public
 * tunnel than on a LAN, where bandwidth is not the limit — a slow free tunnel
 * turned a 140 KB page into a 50-second fetch and, with a default client
 * timeout, into a silently truncated 200 response.
 *
 * Every response also carries an explicit `content-length`. Without it a
 * client cannot tell a complete body from a stream that died halfway, which is
 * the worst failure mode for an agent or script: status 200, truncated content.
 */

import { gzipSync } from 'node:zlib'

/** Below this a compressed body saves nothing worth the CPU. */
const MIN_COMPRESS_BYTES = 1024

/**
 * Read an Accept-Encoding header in either Node or Fetch form.
 * @param {string | string[] | Headers | undefined} header
 * @returns {string}
 */
function acceptEncodingOf(header) {
  if (header === undefined || header === null) return ''
  if (typeof header === 'string') return header.toLowerCase()
  if (Array.isArray(header)) return header.join(',').toLowerCase()
  if (typeof (/** @type {Headers} */ (header).get) === 'function') {
    return String(/** @type {Headers} */ (header).get('accept-encoding') ?? '').toLowerCase()
  }
  return ''
}

/**
 * Encode one snapshot body for the wire.
 * @param {string} text - the snapshot body
 * @param {string | string[] | Headers | undefined} acceptEncoding
 * @returns {{ body: Buffer, encoding: string, length: number }}
 */
export function encodeBody(text, acceptEncoding) {
  const raw = Buffer.from(text, 'utf8')
  const accepted = acceptEncodingOf(acceptEncoding)
  // Only gzip: it is universally supported and the payload is small enough
  // that brotli's extra ratio is not worth a second code path.
  if (raw.byteLength < MIN_COMPRESS_BYTES || !accepted.includes('gzip')) {
    return { body: raw, encoding: '', length: raw.byteLength }
  }
  const body = gzipSync(raw, { level: 9 })
  return { body, encoding: 'gzip', length: body.byteLength }
}
