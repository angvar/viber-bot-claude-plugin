import { chmodSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export type InboundMode = 'auto' | 'off' | 'cloudflared' | 'url'

export interface Config {
  authToken?: string
  senderName?: string
  senderAvatar?: string
  welcomeMessage?: string
  inboundMode: InboundMode
  publicUrl?: string
  host: string
  port: number
  retentionDays: number
  stateDir: string
  envFile: string
  apiBase: string
  cloudflaredBin?: string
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

/** Parse KEY=VALUE lines. Supports optional surrounding quotes and # comments. */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/)
    if (!m) continue
    let value = m[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    out[m[1]] = value
  }
  return out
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

/** Only allow overriding the Viber API base with HTTPS or a loopback test server. */
function safeApiBase(v: string | undefined): string {
  if (!v) return DEFAULT_API_BASE
  try {
    const u = new URL(v)
    const loopback = u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]'
    if (u.protocol === 'https:' || (u.protocol === 'http:' && loopback)) return v.replace(/\/+$/, '')
  } catch {}
  process.stderr.write(`viber-bot: ignoring unsafe VIBER_API_BASE, using ${DEFAULT_API_BASE}\n`)
  return DEFAULT_API_BASE
}

export function defaultStateDir(): string {
  return join(homedir(), '.viber-bot-mcp')
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const stateDir = clean(env.VIBER_STATE_DIR) ?? defaultStateDir()
  mkdirSync(stateDir, { recursive: true, mode: 0o700 })
  try { chmodSync(stateDir, 0o700) } catch {}

  // Optional fallback file for hosts that cannot prompt for plugin options
  // (e.g. Cowork). Values from the real environment always win.
  const envFile = join(stateDir, '.env')
  let fileEnv: Record<string, string> = {}
  try {
    chmodSync(envFile, 0o600)
    fileEnv = parseEnvFile(readFileSync(envFile, 'utf8'))
  } catch {}
  const get = (k: string) => clean(env[k]) ?? clean(fileEnv[k])

  const publicUrl = get('VIBER_PUBLIC_URL')
  return {
    authToken: get('VIBER_AUTH_TOKEN'),
    senderName: get('VIBER_SENDER_NAME'),
    senderAvatar: get('VIBER_SENDER_AVATAR'),
    welcomeMessage: get('VIBER_WELCOME_MESSAGE'),
    inboundMode: parseMode(get('VIBER_INBOUND')),
    publicUrl,
    host: '127.0.0.1',
    port: parseIntIn(get('VIBER_PORT'), 8787, 1024, 65535),
    retentionDays: parseIntIn(get('VIBER_RETENTION_DAYS'), 30, 1, 3650),
    stateDir,
    envFile,
    apiBase: safeApiBase(clean(env.VIBER_API_BASE)),
    cloudflaredBin: get('VIBER_CLOUDFLARED_BIN'),
  }
}
