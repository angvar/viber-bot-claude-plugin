import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'

/**
 * Optional public HTTPS endpoint via a Cloudflare quick tunnel
 * (`cloudflared tunnel --url http://127.0.0.1:PORT`). No Cloudflare account is
 * needed; the URL changes every time the tunnel starts, so the connector
 * re-registers the Viber webhook each time.
 */

const COMMON_PATHS = ['/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared', '/usr/bin/cloudflared']

export function findCloudflared(explicit?: string): string | undefined {
  if (explicit) return existsSync(explicit) ? explicit : undefined
  for (const dir of (process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':')) {
    if (!dir) continue
    for (const name of process.platform === 'win32' ? ['cloudflared.exe'] : ['cloudflared']) {
      const p = `${dir}/${name}`
      if (existsSync(p)) return p
    }
  }
  return COMMON_PATHS.find(p => existsSync(p))
}

export interface Tunnel {
  url: string
  stop(): void
  child: ChildProcess
}

export function startQuickTunnel(bin: string, localUrl: string, timeoutMs = 45_000): Promise<Tunnel> {
  const child = spawn(bin, ['tunnel', '--no-autoupdate', '--url', localUrl], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const stop = () => {
    if (child.exitCode === null && !child.killed) child.kill('SIGTERM')
  }
  return new Promise((resolve, reject) => {
    let done = false
    let tail = ''
    const finish = (err?: Error, url?: string) => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (err) {
        stop()
        reject(err)
      } else resolve({ url: url!, stop, child })
    }
    const timer = setTimeout(() => finish(new Error('cloudflared did not report a tunnel URL in time')), timeoutMs)
    const onData = (buf: Buffer) => {
      const s = buf.toString('utf8')
      tail = (tail + s).slice(-2000)
      const m = s.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)
      if (m) finish(undefined, m[0])
    }
    child.stdout?.on('data', onData)
    child.stderr?.on('data', onData)
    child.on('error', err => finish(err))
    child.on('exit', code => finish(new Error(`cloudflared exited (code ${code}) before the tunnel was ready. Last output: ${tail.trim().slice(-400)}`)))
  })
}
