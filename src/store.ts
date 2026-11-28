import { appendFileSync, chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Local inbox. Viber has no API for reading history, so the connector keeps
 * what arrives through the webhook (and what it sends) in an append-only
 * JSONL file in the plugin's private data directory.
 */

interface UserFields {
  user_name?: string
  country?: string
  language?: string
}

export interface MessageRecord extends UserFields {
  kind: 'message'
  dir: 'in' | 'out'
  ts: number
  token: string
  user_id: string
  type: string
  text?: string
  media?: string
  thumbnail?: string
  file_name?: string
  file_size?: number
  duration?: number
  location?: { lat: number; lon: number }
  contact?: { name?: string; phone_number?: string }
  sticker_id?: number
  tracking_data?: string
}

export interface StatusRecord {
  kind: 'status'
  ts: number
  token: string
  user_id: string
  status: 'delivered' | 'seen' | 'failed'
  desc?: string
}

export interface SubscriptionRecord extends UserFields {
  kind: 'subscribed' | 'unsubscribed' | 'conversation_started'
  ts: number
  token?: string
  user_id: string
  context?: string
  subscribed?: boolean
}

export type StoredRecord = MessageRecord | StatusRecord | SubscriptionRecord

export interface Contact {
  user_id: string
  name?: string
  country?: string
  language?: string
  /** true = can be messaged, false = unsubscribed, null = unknown */
  subscribed: boolean | null
  last_activity: number
  unread: number
  last_message?: { dir: 'in' | 'out'; type: string; preview: string; ts: number }
  /** Set when the user opened the chat without subscribing; one welcome message is allowed for 5 minutes. */
  conversation_started_at?: number
}

export interface MessageView extends MessageRecord {
  delivery?: 'sent' | 'delivered' | 'seen' | 'failed'
  failure?: string
}

const STATUS_RANK = { sent: 0, delivered: 1, seen: 2, failed: 3 } as const

export function preview(m: MessageRecord, max = 120): string {
  if (m.type === 'text' && m.text) return m.text.length > max ? `${m.text.slice(0, max)}…` : m.text
  if (m.type === 'location' && m.location) return `[location ${m.location.lat},${m.location.lon}]`
  if (m.type === 'contact' && m.contact) return `[contact ${m.contact.name ?? ''}]`
  if (m.type === 'file') return `[file ${m.file_name ?? ''}]`
  if (m.type === 'picture' && m.text) return `[picture] ${m.text.slice(0, max)}`
  return `[${m.type}]`
}

export class Store {
  readonly file: string
  private readonly readStateFile: string

  constructor(
    readonly dir: string,
    readonly retentionDays: number,
    private readonly maxRecords = 20_000,
  ) {
    this.file = join(dir, 'events.jsonl')
    this.readStateFile = join(dir, 'read-state.json')
  }

  private cutoff(now = Date.now()): number {
    return now - this.retentionDays * 86_400_000
  }

  append(rec: StoredRecord): void {
    appendFileSync(this.file, `${JSON.stringify(rec)}\n`, { mode: 0o600 })
  }

  /** All records inside the retention window, oldest first. */
  all(): StoredRecord[] {
    let text: string
    try {
      text = readFileSync(this.file, 'utf8')
    } catch {
      return []
    }
    const cutoff = this.cutoff()
    const out: StoredRecord[] = []
    for (const line of text.split('\n')) {
      if (!line) continue
      try {
        const rec = JSON.parse(line) as StoredRecord
        if (typeof rec?.ts === 'number' && rec.ts >= cutoff) out.push(rec)
      } catch {}
    }
    return out
  }

  /** Drop records past retention and cap file size. Only the webhook listener calls this. */
  prune(): number {
    let lines: string[]
    try {
      lines = readFileSync(this.file, 'utf8').split('\n').filter(Boolean)
    } catch {
      return 0
    }
    const kept = this.all().slice(-this.maxRecords)
    const removed = lines.length - kept.length
    if (removed <= 0) return 0
    const tmp = `${this.file}.${process.pid}.tmp`
    writeFileSync(tmp, kept.map(r => JSON.stringify(r)).join('\n') + (kept.length ? '\n' : ''), { mode: 0o600 })
    renameSync(tmp, this.file)
    try { chmodSync(this.file, 0o600) } catch {}
    return removed
  }

  /** Keys used to drop duplicate webhook deliveries (Viber retries on non-200). */
  recentKeys(limit = 2000): Set<string> {
    const keys = new Set<string>()
    for (const r of this.all().slice(-limit)) keys.add(recordKey(r))
    return keys
  }

  readState(): Record<string, number> {
    try {
      const v = JSON.parse(readFileSync(this.readStateFile, 'utf8'))
      return v && typeof v === 'object' ? v : {}
    } catch {
      return {}
    }
  }

  markRead(userId?: string, at = Date.now()): void {
    const state = userId ? this.readState() : {}
    state[userId ?? '*'] = at
    const tmp = `${this.readStateFile}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 })
    renameSync(tmp, this.readStateFile)
  }

  private lastRead(state: Record<string, number>, userId: string): number {
    return Math.max(state[userId] ?? 0, state['*'] ?? 0)
  }

  contacts(): Contact[] {
    const state = this.readState()
    const map = new Map<string, Contact>()
    const get = (id: string, ts: number) => {
      let c = map.get(id)
      if (!c) {
        c = { user_id: id, subscribed: null, last_activity: ts, unread: 0 }
        map.set(id, c)
      }
      c.last_activity = Math.max(c.last_activity, ts)
      return c
    }
    const applyUser = (c: Contact, r: UserFields) => {
      if (r.user_name) c.name = r.user_name
      if (r.country) c.country = r.country
      if (r.language) c.language = r.language
    }
    for (const r of this.all()) {
      if (r.kind === 'status') continue
      const c = get(r.user_id, r.ts)
      if (r.kind === 'message') {
        if (r.dir === 'in') {
          applyUser(c, r)
          c.subscribed = true
          if (r.ts > this.lastRead(state, r.user_id)) c.unread++
        }
        c.last_message = { dir: r.dir, type: r.type, preview: preview(r), ts: r.ts }
      } else if (r.kind === 'subscribed') {
        applyUser(c, r)
        c.subscribed = true
      } else if (r.kind === 'unsubscribed') {
        c.subscribed = false
      } else if (r.kind === 'conversation_started') {
        applyUser(c, r)
        if (typeof r.subscribed === 'boolean') c.subscribed = r.subscribed
        c.conversation_started_at = r.ts
      }
    }
    return [...map.values()].sort((a, b) => b.last_activity - a.last_activity)
  }

  messages(opts: { userId?: string; since?: number; limit?: number; includeOutgoing?: boolean; onlyUnread?: boolean } = {}): MessageView[] {
    const records = this.all()
    const state = opts.onlyUnread ? this.readState() : {}
    const statuses = new Map<string, { delivery: MessageView['delivery']; failure?: string }>()
    // Keyed by token + user: a broadcast shares one token across receivers.
    for (const r of records) {
      if (r.kind !== 'status') continue
      const k = `${r.token}|${r.user_id}`
      const prev = statuses.get(k)
      if (!prev || STATUS_RANK[r.status] > STATUS_RANK[prev.delivery ?? 'sent']) {
        statuses.set(k, { delivery: r.status, failure: r.desc })
      }
    }
    const out: MessageView[] = []
    for (const r of records) {
      if (r.kind !== 'message') continue
      if (opts.userId && r.user_id !== opts.userId) continue
      if (opts.since && r.ts <= opts.since) continue
      if (r.dir === 'out' && opts.includeOutgoing === false) continue
      if (opts.onlyUnread && (r.dir === 'out' || r.ts <= this.lastRead(state, r.user_id))) continue
      const view: MessageView = { ...r }
      if (r.dir === 'out') {
        const s = statuses.get(`${r.token}|${r.user_id}`)
        view.delivery = s?.delivery ?? 'sent'
        if (s?.failure) view.failure = s.failure
      }
      out.push(view)
    }
    const limit = opts.limit ?? 50
    return out.slice(-limit)
  }

  stats(): { records: number; contacts: number; unread: number } {
    const contacts = this.contacts()
    return { records: this.all().length, contacts: contacts.length, unread: contacts.reduce((n, c) => n + c.unread, 0) }
  }
}

export function recordKey(r: StoredRecord): string {
  if (r.kind === 'message') return `m:${r.dir}:${r.token}`
  if (r.kind === 'status') return `s:${r.token}:${r.user_id}:${r.status}`
  return `${r.kind}:${r.user_id}:${r.token ?? r.ts}`
}
