import { createHmac, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { MessageRecord, StoredRecord } from './store.js'
import { parseViberJson } from './viber-api.js'

const MAX_BODY = 1_000_000

/** Viber signs every callback: hex HMAC-SHA256 of the raw body, keyed with the bot token. */
export function verifySignature(raw: Buffer, signature: string | undefined, token: string): boolean {
  if (!signature || !/^[0-9a-f]{64}$/i.test(signature)) return false
  const expected = createHmac('sha256', token).update(raw).digest()
  const given = Buffer.from(signature, 'hex')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

const str = (v: unknown, max = 8000) => (typeof v === 'string' && v ? v.slice(0, max) : undefined)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/** Convert a Viber callback into what the local inbox stores. Unknown events return undefined. */
export function eventToRecord(evt: any): StoredRecord | undefined {
  if (!evt || typeof evt !== 'object') return undefined
  const ts = num(evt.timestamp) ?? Date.now()
  const token = evt.message_token != null ? String(evt.message_token) : undefined
  switch (evt.event) {
    case 'message': {
      const s = evt.sender ?? {}
      const m = evt.message ?? {}
      if (typeof s.id !== 'string' || typeof m.type !== 'string') return undefined
      const rec: MessageRecord = {
        kind: 'message',
        dir: 'in',
        ts,
        token: token ?? `local-${ts}`,
        user_id: s.id,
        user_name: str(s.name, 200),
        country: str(s.country, 8),
        language: str(s.language, 16),
        type: m.type.slice(0, 32),
        text: str(m.text),
        media: str(m.media, 4000),
        thumbnail: str(m.thumbnail, 4000),
        file_name: str(m.file_name, 300),
        file_size: num(m.file_size),
        duration: num(m.duration),
        sticker_id: num(m.sticker_id),
        tracking_data: str(m.tracking_data, 4096),
      }
      if (m.location && typeof m.location === 'object') {
        rec.location = { lat: Number(m.location.lat), lon: Number(m.location.lon) }
      }
      if (m.contact && typeof m.contact === 'object') {
        rec.contact = { name: str(m.contact.name, 200), phone_number: str(m.contact.phone_number, 40) }
      }
      return rec
    }
    case 'subscribed':
    case 'conversation_started': {
      const u = evt.user ?? {}
      if (typeof u.id !== 'string') return undefined
      return {
        kind: evt.event,
        ts,
        token,
        user_id: u.id,
        user_name: str(u.name, 200),
        country: str(u.country, 8),
        language: str(u.language, 16),
        ...(evt.event === 'conversation_started'
          ? { context: str(evt.context, 1000), subscribed: typeof evt.subscribed === 'boolean' ? evt.subscribed : undefined }
          : {}),
      }
    }
    case 'unsubscribed':
      if (typeof evt.user_id !== 'string') return undefined
      return { kind: 'unsubscribed', ts, token, user_id: evt.user_id }
    case 'delivered':
    case 'seen':
    case 'failed':
      if (typeof evt.user_id !== 'string' || !token) return undefined
      return { kind: 'status', ts, token, user_id: evt.user_id, status: evt.event, desc: str(evt.desc, 500) }
    default:
      return undefined
  }
}

export interface ListenerOptions {
  token: string
  host: string
  port: number
  onEvent: (evt: any) => void | Promise<void>
  log?: (msg: string) => void
}

function readBody(req: IncomingMessage): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        resolve(null)
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function reply(res: ServerResponse, code: number, body = ''): void {
  res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(body)
}

/** Start the local webhook receiver. Binds to loopback only; rejects with EADDRINUSE if the port is taken. */
export function startListener(opts: ListenerOptions): Promise<Server> {
  const log = opts.log ?? (() => {})
  const server = createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && (req.url === '/' || req.url === '/health')) return reply(res, 200, 'viber-bot connector: ok')
      if (req.method !== 'POST') return reply(res, 405)
      const raw = await readBody(req)
      if (raw === null) return reply(res, 413)
      let evt: any
      try {
        evt = parseViberJson(raw.toString('utf8'))
      } catch {
        return reply(res, 400)
      }
      // set_webhook's availability check. Answering it changes nothing, so it
      // does not need a signature.
      if (evt?.event === 'webhook') return reply(res, 200)
      const sig = req.headers['x-viber-content-signature']
      if (!verifySignature(raw, Array.isArray(sig) ? sig[0] : sig, opts.token)) {
        log('rejected a webhook call with a missing or invalid signature')
        return reply(res, 401)
      }
      await opts.onEvent(evt)
      return reply(res, 200)
    } catch (err) {
      log(`webhook handler error: ${err instanceof Error ? err.message : String(err)}`)
      if (!res.headersSent) reply(res, 500)
    }
  })
  server.requestTimeout = 15_000
  server.headersTimeout = 10_000
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(opts.port, opts.host, () => {
      server.off('error', reject)
      resolve(server)
    })
  })
}
