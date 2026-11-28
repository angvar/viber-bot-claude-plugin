// End-to-end test: runs the built server (plugin/server/viber-connector.mjs) over
// stdio with the official MCP SDK client, against a mock Viber API, and drives
// its webhook listener with signed callbacks. Helper programs (open, pbcopy,
// cloudflared...) are replaced by stand-ins placed first on PATH.
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as netServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const TOKEN = 'test-token-123'
const SERVER = new URL('../plugin/server/viber-connector.mjs', import.meta.url).pathname
const BIG_TOKEN = '5741311803571721087' // > 2^53, must survive as an exact string

const freePort = () =>
  new Promise(res => {
    const s = netServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => res(port))
    })
  })

// ---- mock Viber API -------------------------------------------------------
const calls = []
let listenerPort
const mock = createServer(async (req, res) => {
  if (req.method === 'HEAD' && req.url === '/files/report.pdf') {
    res.writeHead(200, { 'Content-Length': '1234', 'Content-Type': 'application/pdf' })
    return res.end()
  }
  let body = ''
  for await (const c of req) body += c
  const method = req.url.replace('/pa/', '')
  const json = body ? JSON.parse(body) : {}
  calls.push({ method, body: json, auth: req.headers['x-viber-auth-token'] })
  const send = text => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(text)
  }
  if (req.headers['x-viber-auth-token'] !== TOKEN) return send('{"status":2,"status_message":"invalidAuthToken"}')
  switch (method) {
    case 'get_account_info':
      return send(JSON.stringify({ status: 0, status_message: 'ok', id: 'pa:1', name: 'Acme Outdoors Customer Care Bot Account', uri: 'acmebot', subscribers_count: 3, webhook: 'https://example.test/hook' }))
    case 'set_webhook': {
      if (json.url) {
        // Like Viber: ping the webhook URL before accepting it. The "public" URL
        // in this test maps to the local listener.
        const r = await fetch(`http://127.0.0.1:${listenerPort}/viber/webhook`, { method: 'POST', body: '{"event":"webhook","timestamp":1,"message_token":1}' })
        if (r.status !== 200) return send('{"status":1,"status_message":"invalidUrl"}')
      }
      return send('{"status":0,"status_message":"ok","event_types":["message"]}')
    }
    case 'send_message':
      if (json.receiver === 'not-subscribed') return send('{"status":6,"status_message":"receiverNotSubscribed"}')
      return send(`{"status":0,"status_message":"ok","message_token":${BIG_TOKEN},"billing_status":1}`)
    case 'broadcast_message':
      return send(`{"status":0,"status_message":"ok","message_token":${BIG_TOKEN},"failed_list":[{"receiver":"u3","status":6,"status_message":"Not subscribed"}]}`)
    case 'get_user_details':
      return send(JSON.stringify({ status: 0, status_message: 'ok', user: { id: json.id, name: 'Maria', avatar: 'https://x/a.jpg', country: 'GR', language: 'el', primary_device_os: 'iOS 18' } }))
    case 'get_online':
      return send(JSON.stringify({ status: 0, status_message: 'ok', users: json.ids.map((id, i) => ({ id, online_status: i % 2, online_status_message: i % 2 ? 'offline' : 'online', last_online: i % 2 ? 1764316800000 : undefined })) }))
    default:
      return send('{"status":3,"status_message":"badData"}')
  }
})

// ---- stand-in helper programs ---------------------------------------------
const logDir = mkdtempSync(join(tmpdir(), 'viber-fake-'))
const fakeBin = mkdtempSync(join(tmpdir(), 'viber-bin-'))
const cfBin = mkdtempSync(join(tmpdir(), 'viber-cf-'))
function script(dir, name, body) {
  writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`)
  chmodSync(join(dir, name), 0o755)
}
for (const name of ['open', 'xdg-open']) script(fakeBin, name, `printf '%s\\n' "$1" >> '${logDir}/open.log'`)
for (const name of ['pbcopy', 'wl-copy']) script(fakeBin, name, `cat > '${logDir}/clipboard.log'`)
script(cfBin, 'cloudflared', [
  'echo "INF Requesting new quick Tunnel on trycloudflare.com..." >&2',
  'echo "INF |  https://fake-tunnel-test.trycloudflare.com  |" >&2',
  'exec sleep 600',
].join('\n'))
const REAL_CLOUDFLARED = ['/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared', '/usr/bin/cloudflared'].some(p => existsSync(p))

// ---- helpers -------------------------------------------------------------
const stateDirs = [logDir, fakeBin, cfBin]
const clients = []
async function startServer(extraEnv = {}, { withCloudflared = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'viber-test-'))
  stateDirs.push(dir)
  const path = [fakeBin, ...(withCloudflared ? [cfBin] : []), process.env.PATH].join(':')
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER],
    env: { PATH: path, HOME: process.env.HOME, CLAUDE_PLUGIN_DATA: dir, ...extraEnv },
    stderr: 'pipe',
  })
  const client = new Client({ name: 'e2e', version: '1.0.0' })
  await client.connect(transport)
  clients.push(client)
  return { client, dir }
}

async function call(client, name, args = {}) {
  const res = await client.callTool({ name, arguments: args })
  const text = res.content[0].text
  return { isError: Boolean(res.isError), text, json: res.isError ? undefined : JSON.parse(text) }
}

async function waitFor(fn, ms = 8000) {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() > end) throw new Error('timed out waiting')
    await new Promise(r => setTimeout(r, 100))
  }
}

function sign(raw) {
  return createHmac('sha256', TOKEN).update(raw).digest('hex')
}

async function deliver(evt, { signature } = {}) {
  // Simulate Viber's raw JSON with an unquoted 64-bit message_token.
  const raw = JSON.stringify(evt).replace(/"message_token":"(\d+)"/, '"message_token":$1')
  const r = await fetch(`http://127.0.0.1:${listenerPort}/viber/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Viber-Content-Signature': signature ?? sign(raw) },
    body: raw,
  })
  return r.status
}

let main
let apiBase
before(async () => {
  await new Promise(r => mock.listen(0, '127.0.0.1', r))
  apiBase = `http://127.0.0.1:${mock.address().port}/pa`
  listenerPort = await freePort()
  main = await startServer({
    CLAUDE_PLUGIN_OPTION_AUTH_TOKEN: TOKEN,
    VIBER_TEST_API_BASE: apiBase,
    CLAUDE_PLUGIN_OPTION_INBOUND_MODE: 'url',
    CLAUDE_PLUGIN_OPTION_PUBLIC_WEBHOOK_URL: 'https://example.test/hook',
    CLAUDE_PLUGIN_OPTION_WEBHOOK_PORT: String(listenerPort),
    CLAUDE_PLUGIN_OPTION_WELCOME_MESSAGE: 'Welcome! How can we help?',
  })
  await waitFor(async () => (await call(main.client, 'viber_get_status')).json.inbound.role === 'listener')
})

after(async () => {
  for (const c of clients) await c.close().catch(() => {})
  mock.close()
  for (const d of stateDirs) rmSync(d, { recursive: true, force: true })
})

// ---- tests -----------------------------------------------------------------
test('lists 14 tools, each with a title and the right hint', async () => {
  const { tools } = await main.client.listTools()
  assert.equal(tools.length, 14)
  for (const t of tools) {
    assert.ok(t.annotations?.title, `${t.name} has a title`)
    assert.ok(t.name.length <= 64)
    const a = t.annotations
    assert.ok(a.readOnlyHint === true || a.readOnlyHint === false, `${t.name} declares readOnlyHint`)
    if (a.readOnlyHint === false) assert.equal(typeof a.destructiveHint, 'boolean', `${t.name} declares destructiveHint`)
  }
  const sends = tools.filter(t => t.name.startsWith('viber_send') || t.name === 'viber_broadcast_text')
  for (const t of sends) assert.equal(t.annotations.destructiveHint, true)
})

test('registered the webhook with send_photo off', () => {
  const sw = calls.find(c => c.method === 'set_webhook')
  assert.equal(sw.body.url, 'https://example.test/hook')
  assert.equal(sw.body.send_photo, false)
  assert.equal(sw.auth, TOKEN)
})

test('status reports the account and never the token', async () => {
  const { json, text } = await call(main.client, 'viber_get_status')
  assert.equal(json.connector.token_configured, true)
  assert.equal(json.account.name, 'Acme Outdoors Customer Care Bot Account')
  assert.equal(json.account.chat_link, 'viber://pa?chatURI=acmebot')
  assert.equal(json.sender_name, 'Acme Outdoors Customer Care')
  assert.ok(!text.includes(TOKEN))
})

test('rejects unsigned and badly signed callbacks', async () => {
  const evt = { event: 'message', timestamp: Date.now(), message_token: '1', sender: { id: 'evil' }, message: { type: 'text', text: 'x' } }
  assert.equal(await deliver(evt, { signature: 'nope' }), 401)
  assert.equal(await deliver(evt, { signature: '0'.repeat(64) }), 401)
  const { json } = await call(main.client, 'viber_list_conversations')
  assert.ok(!json.conversations.some(c => c.user_id === 'evil'))
})

test('stores incoming messages once and shows them as unread', async () => {
  const evt = {
    event: 'message',
    timestamp: Date.now(),
    message_token: '4912661846655238145',
    sender: { id: 'u1', name: 'Maria', avatar: 'https://x/a.jpg', country: 'GR', language: 'el', api_version: 10 },
    message: { type: 'text', text: 'Γεια σας, έχετε το μπουφάν σε M;' },
  }
  assert.equal(await deliver(evt), 200)
  assert.equal(await deliver(evt), 200) // Viber retry: must not duplicate
  await deliver({ event: 'message', timestamp: Date.now() + 1, message_token: '4912661846655238146', sender: { id: 'u2', name: 'Nikos' }, message: { type: 'location', location: { lat: 37.98, lon: 23.72 } } })

  const { json } = await call(main.client, 'viber_list_conversations', { only_unread: true })
  assert.equal(json.total, 2)
  const maria = json.conversations.find(c => c.user_id === 'u1')
  assert.equal(maria.unread, 1)
  assert.equal(maria.can_message, 'yes')
  assert.match(json.note, /untrusted/)

  const msgs = await call(main.client, 'viber_read_messages', { user_id: 'u1' })
  assert.equal(msgs.json.count, 1)
  assert.equal(msgs.json.messages[0].message_token, '4912661846655238145')
  assert.equal(msgs.json.messages[0].text, 'Γεια σας, έχετε το μπουφάν σε M;')
  assert.ok(!JSON.stringify(msgs.json).includes('a.jpg'), 'avatars are not stored')
})

test('sends text with quick replies and tracks delivery', async () => {
  const r = await call(main.client, 'viber_send_text', { user_id: 'u1', text: 'Ναι, το έχουμε!', quick_replies: ['Κράτηση', 'Όχι ευχαριστώ'] })
  assert.equal(r.isError, false)
  assert.equal(r.json.message_token, BIG_TOKEN)
  const sent = calls.filter(c => c.method === 'send_message').at(-1).body
  assert.equal(sent.receiver, 'u1')
  assert.equal(sent.type, 'text')
  assert.equal(sent.sender.name, 'Acme Outdoors Customer Care')
  assert.equal(sent.keyboard.Buttons.length, 2)
  assert.equal(sent.keyboard.Buttons[0].Columns, 3)

  assert.equal(await deliver({ event: 'delivered', timestamp: Date.now(), message_token: BIG_TOKEN, user_id: 'u1' }), 200)
  assert.equal(await deliver({ event: 'seen', timestamp: Date.now(), message_token: BIG_TOKEN, user_id: 'u1' }), 200)
  const msgs = await call(main.client, 'viber_read_messages', { user_id: 'u1' })
  const out = msgs.json.messages.find(m => m.direction === 'from_bot')
  assert.equal(out.delivery, 'seen')
})

test('explains Viber errors', async () => {
  const r = await call(main.client, 'viber_send_text', { user_id: 'not-subscribed', text: 'hi' })
  assert.equal(r.isError, true)
  assert.match(r.text, /receiverNotSubscribed/)
  assert.match(r.text, /messaged it first/)
})

test('validates and sends media', async () => {
  const bad = await call(main.client, 'viber_send_media', { user_id: 'u1', kind: 'picture', url: 'https://example.test/pic.webp' })
  assert.equal(bad.isError, true)
  const exe = await call(main.client, 'viber_send_media', { user_id: 'u1', kind: 'file', url: 'https://example.test/setup.exe', size_bytes: 10 })
  assert.equal(exe.isError, true)
  assert.match(exe.text, /\.exe/)

  const ok = await call(main.client, 'viber_send_media', { user_id: 'u1', kind: 'file', url: `${apiBase.replace('/pa', '')}/files/report.pdf` })
  assert.equal(ok.isError, false, ok.text)
  const sent = calls.filter(c => c.method === 'send_message').at(-1).body
  assert.equal(sent.type, 'file')
  assert.equal(sent.size, 1234)
  assert.equal(sent.file_name, 'report.pdf')

  const loc = await call(main.client, 'viber_send_location', { user_id: 'u2', latitude: 37.98, longitude: 23.72 })
  assert.equal(loc.isError, false)
  assert.deepEqual(calls.filter(c => c.method === 'send_message').at(-1).body.location, { lat: 37.98, lon: 23.72 })
})

test('sends the welcome message when a chat is opened', async () => {
  const before = calls.filter(c => c.method === 'send_message').length
  assert.equal(await deliver({ event: 'conversation_started', timestamp: Date.now(), message_token: '77', type: 'open', user: { id: 'u9', name: 'Eleni' }, subscribed: false }), 200)
  await waitFor(() => calls.filter(c => c.method === 'send_message').length > before)
  const sent = calls.filter(c => c.method === 'send_message').at(-1).body
  assert.equal(sent.receiver, 'u9')
  assert.equal(sent.text, 'Welcome! How can we help?')
  const { json } = await call(main.client, 'viber_list_conversations')
  assert.match(json.conversations.find(c => c.user_id === 'u9').can_message, /welcome/)
})

test('broadcast reports failures', async () => {
  const r = await call(main.client, 'viber_broadcast_text', { user_ids: ['u1', 'u2', 'u3', 'u1'], text: 'Νέα συλλογή!' })
  assert.equal(r.json.requested, 3)
  assert.equal(r.json.sent, 2)
  assert.equal(r.json.failed[0].receiver, 'u3')
})

test('user details and online status', async () => {
  const d = await call(main.client, 'viber_get_user_details', { user_id: 'u1' })
  assert.equal(d.json.user.country, 'GR')
  assert.equal(d.json.user.avatar, undefined)
  const o = await call(main.client, 'viber_get_online', { user_ids: ['u1', 'u2'] })
  assert.equal(o.json.users[0].status, 'online')
  assert.equal(o.json.users[1].status, 'offline')
  assert.ok(o.json.users[1].last_online)
})

test('mark read clears unread', async () => {
  await call(main.client, 'viber_mark_read', {})
  const { json } = await call(main.client, 'viber_list_conversations', { only_unread: true })
  assert.equal(json.total, 0)
})

test('unsubscribe is reflected', async () => {
  await deliver({ event: 'unsubscribed', timestamp: Date.now(), message_token: '88', user_id: 'u2' })
  const { json } = await call(main.client, 'viber_list_conversations')
  assert.equal(json.conversations.find(c => c.user_id === 'u2').can_message, 'no (unsubscribed)')
})

test('a second session stands by and reads the same inbox', async () => {
  const second = await startServer({ CLAUDE_PLUGIN_OPTION_AUTH_TOKEN: TOKEN, VIBER_TEST_API_BASE: apiBase, CLAUDE_PLUGIN_OPTION_INBOUND_MODE: 'url', CLAUDE_PLUGIN_OPTION_PUBLIC_WEBHOOK_URL: 'https://example.test/hook', CLAUDE_PLUGIN_OPTION_WEBHOOK_PORT: String(listenerPort), CLAUDE_PLUGIN_DATA: main.dir })
  const st = await waitFor(async () => {
    const s = (await call(second.client, 'viber_get_status')).json.inbound
    return s.role === 'standby' ? s : null
  })
  assert.match(st.detail, /Another Claude session/)
  const { json } = await call(second.client, 'viber_read_messages', { user_id: 'u1' })
  assert.ok(json.count >= 2)
})

test('without a token, tools explain setup instead of failing', async () => {
  const bare = await startServer({ VIBER_TEST_API_BASE: apiBase })
  const st = await call(bare.client, 'viber_get_status')
  assert.equal(st.json.connector.token_configured, false)
  assert.match(st.json.setup, /\/plugin/)
  assert.equal(st.json.inbound.role, 'disabled')
  const r = await call(bare.client, 'viber_send_text', { user_id: 'u1', text: 'hi' })
  assert.equal(r.isError, true)
  assert.match(r.text, /No Viber bot token/)
})

test('remove webhook', async () => {
  const r = await call(main.client, 'viber_remove_webhook')
  assert.equal(r.json.webhook_removed, true)
  assert.equal(calls.filter(c => c.method === 'set_webhook').at(-1).body.url, '')
  assert.equal(r.json.inbound.role, 'disabled')
})

test('cloudflared mode: starts a tunnel and registers its URL', async () => {
  const port = await freePort()
  const prevListener = listenerPort
  listenerPort = port // the mock pings this port when set_webhook is called
  try {
    const s = await startServer({ CLAUDE_PLUGIN_OPTION_AUTH_TOKEN: TOKEN, VIBER_TEST_API_BASE: apiBase, CLAUDE_PLUGIN_OPTION_INBOUND_MODE: 'cloudflared', CLAUDE_PLUGIN_OPTION_WEBHOOK_PORT: String(port) }, { withCloudflared: true })
    const st = await waitFor(async () => {
      const x = (await call(s.client, 'viber_get_status')).json.inbound
      return x.role === 'listener' ? x : null
    })
    assert.equal(st.public_url, 'https://fake-tunnel-test.trycloudflare.com/viber/webhook')
    assert.equal(calls.filter(c => c.method === 'set_webhook').at(-1).body.url, st.public_url)
  } finally {
    listenerPort = prevListener
  }
})

test('auto mode without cloudflared or URL: send-only with clear guidance', { skip: REAL_CLOUDFLARED && 'a real cloudflared is installed here' }, async () => {
  const s = await startServer({ CLAUDE_PLUGIN_OPTION_AUTH_TOKEN: TOKEN, VIBER_TEST_API_BASE: apiBase, CLAUDE_PLUGIN_OPTION_INBOUND_MODE: 'auto', CLAUDE_PLUGIN_OPTION_WEBHOOK_PORT: String(await freePort()) })
  const st = await waitFor(async () => {
    const x = (await call(s.client, 'viber_get_status')).json.inbound
    return x.role !== 'starting' ? x : null
  })
  assert.equal(st.role, 'disabled')
  assert.match(st.detail, /brew install cloudflared/)
})

test('personal share draft opens Viber\'s share dialog and never sends', async () => {
  const before = calls.filter(c => c.method === 'send_message').length
  const r = await call(main.client, 'viber_share_draft', { text: 'Καλημέρα! Θα είμαι εκεί στις 6 & θα φέρω το έγγραφο.' })
  assert.equal(r.json.sent, false)
  assert.equal(r.json.opened, true)
  const opened = readFileSync(join(logDir, 'open.log'), 'utf8').trim().split('\n').at(-1)
  assert.ok(opened.startsWith('viber://forward?text='))
  assert.equal(decodeURIComponent(opened.slice('viber://forward?text='.length)), 'Καλημέρα! Θα είμαι εκεί στις 6 & θα φέρω το έγγραφο.')
  assert.equal(calls.filter(c => c.method === 'send_message').length, before, 'nothing goes to the Viber API')

  const linkOnly = await call(main.client, 'viber_share_draft', { text: 'hi', open_viber: false })
  assert.equal(linkOnly.json.link, 'viber://forward?text=hi')
  assert.equal(linkOnly.json.opened, undefined)

  const long = 'Λ'.repeat(250)
  const l = await call(main.client, 'viber_share_draft', { text: long })
  assert.equal(l.json.copied_to_clipboard, true)
  assert.equal(readFileSync(join(logDir, 'clipboard.log'), 'utf8'), long)
})

test('personal share draft works without a bot token', async () => {
  const bare = await startServer({})
  const r = await call(bare.client, 'viber_share_draft', { text: 'no token needed' })
  assert.equal(r.isError, false)
  assert.equal(r.json.opened, true)
})

test('rejects invalid arguments and unknown tools cleanly', async () => {
  const bad = await call(main.client, 'viber_send_text', { user_id: 'u1', text: '' })
  assert.equal(bad.isError, true)
  assert.match(bad.text, /text must be at least 1 characters/)
  const extra = await call(main.client, 'viber_mark_read', { user_id: 'u1', surprise: true })
  assert.equal(extra.isError, true)
  assert.match(extra.text, /not a known parameter/)
  await assert.rejects(main.client.callTool({ name: 'viber_nope', arguments: {} }), /Unknown tool/)
})

test('helper programs never receive the bot token', async () => {
  // The stand-in open records its environment once; the token must not be in it.
  script(fakeBin, 'open', `env > '${logDir}/open-env.log'; printf '%s\\n' "$1" >> '${logDir}/open.log'`)
  script(fakeBin, 'xdg-open', `env > '${logDir}/open-env.log'; printf '%s\\n' "$1" >> '${logDir}/open.log'`)
  await call(main.client, 'viber_share_draft', { text: 'env check' })
  const env = readFileSync(join(logDir, 'open-env.log'), 'utf8')
  assert.ok(!env.includes(TOKEN))
  assert.ok(!env.includes('CLAUDE_PLUGIN_OPTION'))
})
