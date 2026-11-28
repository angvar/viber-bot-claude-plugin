/**
 * Environment for helper programs (cloudflared, open, pbcopy). Only the
 * variables they need to run are passed on, read by name, so nothing else
 * from the user's environment (and never the bot token) reaches them.
 */
export function childEnv(): Record<string, string> {
  const pick: [string, string | undefined][] = [
    ['PATH', process.env.PATH],
    ['HOME', process.env.HOME],
    ['USERPROFILE', process.env.USERPROFILE],
    ['SystemRoot', process.env.SystemRoot],
    ['TEMP', process.env.TEMP],
    ['TMP', process.env.TMP],
    ['TMPDIR', process.env.TMPDIR],
    ['LANG', process.env.LANG],
    ['DISPLAY', process.env.DISPLAY],
    ['WAYLAND_DISPLAY', process.env.WAYLAND_DISPLAY],
    ['XDG_RUNTIME_DIR', process.env.XDG_RUNTIME_DIR],
  ]
  const out: Record<string, string> = {}
  for (const [k, v] of pick) if (v !== undefined) out[k] = v
  return out
}
