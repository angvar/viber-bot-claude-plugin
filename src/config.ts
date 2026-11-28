import { chmodSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export type InboundMode = 'auto' | 'off' | 'cloudflared' | 'url'

export interface Config {
  authToken?: string
  senderName?: string
  welcomeMessage?: string
  inboundMode: InboundMode
  publicUrl?: string
  host: string
  port: number
  retentionDays: number
  stateDir: string
  apiBase: string
}

const DEFAULT_API_BASE = 'https://chatapi.viber.com/pa'

/**
 * Plugin hosts substitute `${user_config.x}` into env. When an option was never
 * set, some hosts pass the placeholder through literally or as an empty
 * string. Treat both as "not set".
 */
export function clean(v: string | undefined): string | undefined {
  if (v === undefined) return undefined
  const t = v.trim()
  if (!t) return undefined
  if (/^\$\{[^}]*\}$/.test(t)) return undefined
  return t
}

function parseMode(v: string | undefined): InboundMode {
  const t = (v ?? '').toLowerCase()
  if (t === 'off' || t === 'cloudflared' || t === 'url' || t === 'auto') return t
  return 'auto'
}

function parseIntIn(v: string | undefined, def: number, min: number, max: number): number {
  const n = Number.parseInt(v ?? '', 10)
  if (!Number.isFinite(n)) return def
  return Math.min(max, Math.max(min, n))
}

/** Tests may point the client at a mock API, but only on the loopback interface. */
function testApiBase(v: string | undefined): string {
  if (!v) return DEFAULT_API_BASE
  try {
    const u = new URL(v)
    if (u.protocol === 'http:' && u.hostname === '127.0.0.1') return v.replace(/\/+$/, '')
  } catch {}
  return DEFAULT_API_BASE
}

/**
 * Reads only the plugin's own settings, by name. Claude Code passes each
 * plugin option as CLAUDE_PLUGIN_OPTION_<KEY> (see .mcp.json) and the
 * plugin's private data folder as CLAUDE_PLUGIN_DATA.
 */
export function loadConfig(): Config {
  const stateDir = clean(process.env.CLAUDE_PLUGIN_DATA) ?? join(homedir(), '.viber-connector')
  mkdirSync(stateDir, { recursive: true, mode: 0o700 })
  try { chmodSync(stateDir, 0o700) } catch {}

  return {
    authToken: clean(process.env.CLAUDE_PLUGIN_OPTION_AUTH_TOKEN),
    senderName: clean(process.env.CLAUDE_PLUGIN_OPTION_SENDER_NAME),
    welcomeMessage: clean(process.env.CLAUDE_PLUGIN_OPTION_WELCOME_MESSAGE),
    inboundMode: parseMode(clean(process.env.CLAUDE_PLUGIN_OPTION_INBOUND_MODE)),
    publicUrl: clean(process.env.CLAUDE_PLUGIN_OPTION_PUBLIC_WEBHOOK_URL),
    host: '127.0.0.1',
    port: parseIntIn(clean(process.env.CLAUDE_PLUGIN_OPTION_WEBHOOK_PORT), 8787, 1024, 65535),
    retentionDays: parseIntIn(clean(process.env.CLAUDE_PLUGIN_OPTION_RETENTION_DAYS), 30, 1, 3650),
    stateDir,
    apiBase: testApiBase(clean(process.env.VIBER_TEST_API_BASE)),
  }
}
