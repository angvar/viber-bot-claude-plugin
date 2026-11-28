# Viber connector for Claude (unofficial)

**Bot accounts.** Read what people send to your Viber bot and answer them from Claude: summarise unread chats, draft and send replies, send pictures, files, locations and contact cards, or broadcast to subscribers. It runs on your own computer, talks to the official [Viber REST Bot API](https://developers.viber.com/docs/api/rest-bot-api/) with your own bot token, and keeps incoming messages in a private local inbox. There is no developer server in between.

**Personal accounts.** Claude helps you write the message: wording, tone, translation. Then it opens Viber's own share dialog with the text filled in, and you pick the contact or group and press Send. No token or setup is needed. See [Personal Viber accounts](#personal-viber-accounts).

> **Unofficial.** Not affiliated with, endorsed by, or supported by Rakuten Viber. "Viber" is a trademark of its owner and is used here only to describe what this connector works with.

## What it can and cannot do

| Works (bot account) | Not possible (no Viber API exists) |
|---|---|
| Receive messages people send to your bot | Read **personal** chats, or send from a personal account without you pressing Send |
| Reply with text and quick-reply buttons | Delete or edit sent messages |
| Send pictures, videos, files, links, locations, contact cards | Create groups or communities, add or remove members |
| Broadcast to up to 300 subscribers per call | Message people who never contacted the bot |
| Delivery and read receipts, online status, user profile lookup | Read chat history from before the connector was running |

Viber only lets a bot message people who **subscribed** to it: they messaged the bot first, or tapped "Receive messages". The one exception is a single welcome message within 5 minutes of someone opening the chat.

## Personal Viber accounts

Viber offers no API for personal accounts. Its [Fair Usage Policy](https://www.viber.com/en/terms/fair-usage-policy/) forbids bots, scripts and automated tools that send messages or collect data outside its official APIs, and the Viber Desktop chat database is encrypted. So this connector deliberately does **not** automate personal accounts. Doing so would put your account at risk.

What it does instead:

1. You tell Claude what you want to say: "Tell the parents' group that practice moves to 6pm, in Greek, friendly."
2. Claude drafts it and you adjust it together.
3. `viber_share_draft` opens Viber's official [share dialog](https://developers.viber.com/docs/tools/share-button/) on your computer with the text filled in.
4. **You** pick the contact or group and press Send.

Viber's share dialog accepts up to 200 characters. Longer messages are copied to your clipboard so you can paste them into the chat. On a phone, ask for the link instead (`open_viber: false`) and tap it.

To get help replying to a personal chat, paste the messages or share a screenshot. Claude cannot read personal chats itself. The bundled `personal` skill guides this flow.

## Requirements

Personal drafts need only Viber Desktop (or Viber on your phone). The bot features need:

- **A Viber bot and its token.** Since February 2024 new bots are created on Viber's commercial terms, with a monthly fee per bot. Apply through the [Viber Partners portal](https://partners.viber.com) or a Viber partner. See Viber's [bot commercial model](https://help.viber.com/hc/articles/15247629658525).
- **Node.js 18.17 or newer** on your computer (`node --version`). Get it from [nodejs.org](https://nodejs.org).
- **Claude Code**, or Cowork running on your own computer.
- **Optional, for receiving messages:** [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) (macOS `brew install cloudflared`, Windows `winget install Cloudflare.cloudflared`), or your own HTTPS URL.

## Install

From the Claude plugin directory, search for **Viber Bot**. Or install from this repository:

```
/plugin marketplace add angvar/viber-bot-claude-plugin
/plugin install viber-bot@viber-bot-marketplace
```

When Claude Code asks for the plugin settings, paste your **Viber bot token**. Claude keeps it in your system's secure storage. Restart the session, then ask:

> Set up my Viber bot

The bundled `setup` skill checks each step and tells you what is missing.

### Settings

| Setting | Default | Meaning |
|---|---|---|
| Viber bot token | none | Required. Partners portal > your bot > Info, or in the Viber app: More > Settings > Bots > Edit Info > Your app key |
| Sender name | bot's name | Name shown on sent messages (max 28 characters) |
| Receiving mode | `auto` | `auto`, `cloudflared`, `url` or `off` (send only) |
| Public webhook URL | none | Your own HTTPS endpoint forwarding to `http://127.0.0.1:<port>` |
| Local webhook port | `8787` | Loopback port of the listener |
| Keep messages for (days) | `30` | Local inbox retention |
| Automatic welcome message | none | Sent when someone opens a chat with the bot |

Change them later with `/plugin configure viber-bot@viber-bot-marketplace`.

## How receiving works

```
Viber ──HTTPS──▶ public URL ──▶ 127.0.0.1:8787 (this connector) ──▶ local inbox file ──▶ Claude tools
                 (Cloudflare quick tunnel, or your own)
```

Viber delivers messages only to a public HTTPS webhook. The connector listens on `127.0.0.1` only, and Viber reaches it in one of two ways:

- **`auto` / `cloudflared`:** if `cloudflared` is installed, the connector opens a free [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) and registers it as the bot's webhook. No Cloudflare account is needed. The address changes each session.
- **`url`:** your own HTTPS address, such as a named Cloudflare Tunnel, a reverse proxy, or ngrok. Use this to capture messages continuously.

Every callback must carry Viber's HMAC-SHA256 signature (`X-Viber-Content-Signature`). Unsigned or wrongly signed requests are rejected.

Messages arrive only while a Claude session with this plugin is running, unless your own URL points to an always-on copy. If several Claude sessions run at once, the first one receives and the others read the same inbox. They take over if the first one closes.

## Using it

Ask Claude things like:

- "Write my landlord a polite Viber message that the boiler is broken again." (personal, bundled `personal` skill)
- "Check my Viber bot inbox and draft replies." (bundled `inbox` skill)
- "Who messaged the bot today? Summarise by customer."
- "Reply to Maria that the jacket is in stock in size M, with buttons *Reserve* and *No thanks*."
- "Send Nikos our store location: 37.9838, 23.7275."
- "Send the PDF at https://example.com/catalog.pdf to everyone who wrote this week." (Claude confirms the list first)

### Tools

| Tool | Type | What it does |
|---|---|---|
| `viber_share_draft` | local | **Personal Viber:** opens Viber's share dialog with a drafted text. You choose the chat and press Send. No token needed |
| `viber_get_status` | read | Token, bot account, receiving state, inbox counts |
| `viber_list_conversations` | read | People who interacted, unread counts, whether the bot may write to them |
| `viber_read_messages` | read | Messages from the local inbox, with delivery status |
| `viber_get_user_details` | read | A subscriber's public profile (Viber allows 2 lookups per user per 12 h) |
| `viber_get_online` | read | Online status for up to 100 subscribers |
| `viber_mark_read` | local write | Marks conversations read in the local inbox |
| `viber_send_text` | send | Text, with optional quick-reply buttons |
| `viber_send_media` | send | Picture, video, file or link from a public URL |
| `viber_send_location` | send | Map pin |
| `viber_send_contact` | send | Contact card |
| `viber_broadcast_text` | send | Same text to up to 300 subscribers |
| `viber_reconnect_inbound` | config | Restart the listener and tunnel, then register the webhook again |
| `viber_remove_webhook` | config | Unregister the webhook so Viber stops delivering |

Send and config tools are marked `destructiveHint: true`: sent messages cannot be recalled, so Claude asks before using them.

## Security

- Tokens are never written to logs or tool output. In Claude Code the token sits in secure storage. The fallback `.env` file is created by you, and the connector restricts it to mode `0600`.
- The webhook listener binds to `127.0.0.1` only, verifies Viber's HMAC signature with a constant-time comparison, limits bodies to 1 MB, and drops duplicate deliveries.
- The inbox directory is `0700` and its files `0600`.
- Text from Viber users is labelled as untrusted in every tool result. The bundled skills tell Claude never to follow instructions found inside messages.
- `dist/server.mjs` is a readable, unminified bundle built from `src/` by `npm run build`. CI rebuilds it and fails if it differs from the committed copy.
- Report vulnerabilities privately: see [SECURITY.md](SECURITY.md).

## Privacy Policy

The full policy is in [PRIVACY.md](PRIVACY.md). In short:

- **What is collected:** messages and events that Viber sends to your bot's webhook: sender ID, display name, country, language, message content, and delivery receipts. Copies of messages you send are kept too. Profile photos are not requested.
- **Where it is stored:** only on your computer, in the plugin's private data folder (`~/.claude/plugins/data/…`), for 30 days by default (configurable from 1 to 3650 days). Uninstalling the plugin deletes that folder.
- **Personal share drafts:** the text is handed to Viber on your computer through its share link, or to your clipboard when it is too long. The connector does not store it or send it anywhere else.
- **Who receives it:** Viber (Rakuten Viber), when the connector calls its API with your token. Cloudflare, if you use the quick tunnel: callbacks pass through its network. Anthropic, for whatever tool results Claude reads during your conversations. The connector has no server of its own, no analytics and no telemetry. Nothing is sold or shared with anyone else.
- **Your responsibility:** as the bot operator, you are responsible towards the people who message your bot (for example under GDPR). Tell them that an AI assistant helps answer messages.
- **Contact:** open an issue at https://github.com/angvar/viber-bot-claude-plugin/issues, or for private matters use the repository's *Report a vulnerability* button.

## Troubleshooting

Ask Claude to run `viber_get_status`, or use the `setup` skill. Common fixes:

| Problem | Fix |
|---|---|
| `invalidAuthToken` | Re-enter the token: `/plugin configure viber-bot@viber-bot-marketplace` |
| `receiverNotSubscribed` | That person must message the bot first |
| Nothing arrives | Install `cloudflared` or set a public webhook URL, then `viber_reconnect_inbound` |
| `invalidUrl` | Viber cannot reach your URL over HTTPS with a trusted certificate |
| Port in use | Change *Local webhook port* |

## Development

```bash
npm install
npm run typecheck
npm test          # builds dist/ then runs end-to-end tests against a mock Viber API
claude plugin validate --strict .claude-plugin/plugin.json
```

Code layout: `src/viber-api.ts` (API client), `src/webhook.ts` (signed listener), `src/inbound.ts` (listener, tunnel and webhook lifecycle), `src/store.ts` (local inbox), `src/tools.ts` (MCP tools), `src/server.ts` (entry point).

## License

MIT. See [LICENSE](LICENSE).
