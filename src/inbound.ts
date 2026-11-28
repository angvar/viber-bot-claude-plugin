import type { Server } from 'node:http'
import type { Config } from './config.js'
import { recordKey, type Store } from './store.js'
import { findCloudflared, startQuickTunnel, type Tunnel } from './tunnel.js'
import { ViberApiError, type ViberClient } from './viber-api.js'
import { eventToRecord, startListener } from './webhook.js'

export type InboundRole = 'disabled' | 'starting' | 'listener' | 'standby' | 'error'

export interface InboundStatus {
  mode: Config['inboundMode']
  role: InboundRole
  detail: string
  local_url?: string
  public_url?: string
  webhook_registered_at?: string
  last_error?: string
}

const WEBHOOK_PATH = '/viber/webhook'
const STANDBY_RETRY_MS = 60_000
const TUNNEL_RESTART_MS = 30_000
const PRUNE_EVERY_MS = 6 * 3_600_000

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/**
 * Owns the inbound side: a loopback HTTP listener, an optional Cloudflare
 * quick tunnel, and the Viber webhook registration.
 *
 * Several Claude sessions can run this server at once. The first one to bind
 * the port becomes the listener; the rest stand by, read the same inbox file,
 * and take over if the listener goes away.
 */
export class InboundManager {
  private server?: Server
  private tunnel?: Tunnel
  private retryTimer?: NodeJS.Timeout
  private pruneTimer?: NodeJS.Timeout
  private seen = new Set<string>()
  private stopping = false
  private state: InboundStatus

  constructor(
    private readonly cfg: Config,
    private readonly client: ViberClient | undefined,
    private readonly store: Store,
    private readonly hooks: { welcome?: (userId: string) => Promise<void>; log: (msg: string) => void },
  ) {
    this.state = { mode: cfg.inboundMode, role: 'starting', detail: 'Starting.' }
  }

  get localUrl(): string {
    // Always loopback: the listener binds to 127.0.0.1 only.
    return `http://127.0.0.1:${this.cfg.port}`
  }

  status(): InboundStatus {
    return { ...this.state }
  }

  private set(role: InboundRole, detail: string, extra: Partial<InboundStatus> = {}) {
    this.state = { mode: this.cfg.inboundMode, role, detail, ...extra }
    this.hooks.log(`inbound: ${role} - ${detail}`)
  }

  /** Decide how (and whether) to receive messages. Never throws. */
  async start(): Promise<void> {
    this.stopping = false
    try {
      await this.startInner()
    } catch (err) {
      this.set('error', 'Inbound setup failed. Sending still works. Fix the cause, then use viber_reconnect_inbound.', {
        local_url: this.server ? this.localUrl : undefined,
        last_error: errMsg(err),
      })
    }
  }

  private plan(): { kind: 'url'; url: string } | { kind: 'cloudflared'; bin: string } | { kind: 'none'; role: InboundRole; detail: string } {
    const { inboundMode: mode, publicUrl } = this.cfg
    if (!this.client) return { kind: 'none', role: 'disabled', detail: 'No bot token configured, so nothing can be received yet.' }
    if (mode === 'off') return { kind: 'none', role: 'disabled', detail: 'Receiving is turned off (inbound_mode = off). Sending still works.' }
    if (mode === 'url' || (mode === 'auto' && publicUrl)) {
      if (!publicUrl) return { kind: 'none', role: 'error', detail: 'inbound_mode is "url" but public_webhook_url is empty.' }
      if (!/^https:\/\//i.test(publicUrl)) return { kind: 'none', role: 'error', detail: 'public_webhook_url must start with https:// (Viber requires a trusted TLS certificate).' }
      return { kind: 'url', url: publicUrl }
    }
    const bin = findCloudflared()
    if (!bin) {
      const detail =
        'cloudflared is not installed, so there is no public HTTPS address for Viber to deliver messages to. ' +
        'Install it (macOS: brew install cloudflared; Windows: winget install Cloudflare.cloudflared) and restart, ' +
        'or set public_webhook_url to your own HTTPS endpoint that forwards to ' + this.localUrl + '. Sending works without it.'
      return { kind: 'none', role: mode === 'cloudflared' ? 'error' : 'disabled', detail }
    }
    return { kind: 'cloudflared', bin }
  }

  private async startInner(): Promise<void> {
    const plan = this.plan()
    if (plan.kind === 'none') return this.set(plan.role, plan.detail)

    try {
      this.server = await startListener({
        token: this.cfg.authToken!,
        host: this.cfg.host,
        port: this.cfg.port,
        onEvent: evt => this.handleEvent(evt),
        log: this.hooks.log,
      })
    } catch (err: any) {
      if (err?.code === 'EADDRINUSE') {
        this.set('standby', `Another Claude session on this computer is already receiving Viber messages on port ${this.cfg.port}. This session reads the same inbox and will take over if that session ends.`)
        this.scheduleRetry(STANDBY_RETRY_MS)
        return
      }
      throw err
    }

    this.seen = this.store.recentKeys()
    try {
      const removed = this.store.prune()
      if (removed) this.hooks.log(`inbox: pruned ${removed} records past retention`)
    } catch {}
    this.pruneTimer = setInterval(() => { try { this.store.prune() } catch {} }, PRUNE_EVERY_MS)
    this.pruneTimer.unref()

    let publicUrl: string
    if (plan.kind === 'url') {
      publicUrl = plan.url
    } else {
      this.set('starting', 'Opening a Cloudflare quick tunnel.')
      this.tunnel = await startQuickTunnel(plan.bin, this.localUrl)
      publicUrl = this.tunnel.url + WEBHOOK_PATH
      const tunnel = this.tunnel
      tunnel.child.on('exit', () => {
        if (this.stopping || this.tunnel !== tunnel) return
        this.set('error', 'The Cloudflare tunnel stopped. Retrying shortly.', { local_url: this.localUrl })
        this.closeLocal()
        this.scheduleRetry(TUNNEL_RESTART_MS)
      })
    }

    await this.registerWebhook(publicUrl, plan.kind === 'cloudflared' ? 6 : 2)
    this.set('listener', 'Receiving Viber messages in this session.', {
      local_url: this.localUrl,
      public_url: publicUrl,
      webhook_registered_at: new Date().toISOString(),
    })
  }

  private async registerWebhook(url: string, attempts: number): Promise<void> {
    // A new quick tunnel can take a few seconds before Viber can reach it.
    const delays = [0, 3_000, 5_000, 8_000, 12_000, 20_000]
    let last: unknown
    for (let i = 0; i < attempts; i++) {
      if (delays[i]) await sleep(delays[i])
      if (this.stopping) return
      try {
        await this.client!.setWebhook(url)
        return
      } catch (err) {
        last = err
        if (err instanceof ViberApiError && err.code !== 1) break // only an unreachable URL is worth retrying
      }
    }
    throw last
  }

  private async handleEvent(evt: any): Promise<void> {
    const rec = eventToRecord(evt)
    if (!rec) return
    const key = recordKey(rec)
    if (this.seen.has(key)) return
    if (this.seen.size > 5_000) this.seen = this.store.recentKeys()
    this.seen.add(key)
    this.store.append(rec)
    if (rec.kind === 'conversation_started' && this.hooks.welcome) {
      this.hooks.welcome(rec.user_id).catch(err => this.hooks.log(`welcome message failed: ${errMsg(err)}`))
    }
  }

  private scheduleRetry(ms: number) {
    clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => {
      if (!this.stopping) void this.start()
    }, ms)
    this.retryTimer.unref()
  }

  private closeLocal() {
    clearInterval(this.pruneTimer)
    this.pruneTimer = undefined
    const t = this.tunnel
    this.tunnel = undefined
    t?.stop()
    this.server?.close()
    this.server = undefined
  }

  /** Tear down and set everything up again (new tunnel URL, re-registered webhook). */
  async reconnect(): Promise<InboundStatus> {
    this.stop()
    await this.start()
    return this.status()
  }

  /** Called after the webhook was removed on purpose. */
  markRemoved(): void {
    this.stop()
    this.set('disabled', 'The Viber webhook was removed, so nothing is received. Use viber_reconnect_inbound to register it again.')
  }

  stop(): void {
    this.stopping = true
    clearTimeout(this.retryTimer)
    this.closeLocal()
  }
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
