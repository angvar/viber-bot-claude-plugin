---
name: setup
description: Set up or troubleshoot the Viber Bot connector - get a bot token, enter it in the plugin settings, turn on receiving (Cloudflare quick tunnel or your own HTTPS URL), and check that everything works. Use when the user asks to connect Viber, set up the Viber bot, or when a viber_* tool reports a setup problem.
---

# Set up the Viber Bot connector

This plugin works with a **Viber bot account** through the official Viber Bot API. It cannot read or send from a personal Viber account. Say so plainly if the user expects personal chats.

Start by calling `viber_get_status`. It tells you which of the steps below are still missing. Then walk the user through only those steps, one at a time.

## 1. Get a bot and its token

- New bots are created on Viber's commercial terms (since February 2024): the user applies through the Viber Partners portal or a Viber partner, and Viber charges a monthly fee per bot. Point them to https://partners.viber.com and Viber's bot commercial model article: https://help.viber.com/hc/articles/15247629658525
- Existing bots: the token is in the Partners portal (bot > Info), or in the Viber app under More > Settings > Bots > Edit Info > "Your app key".

## 2. Enter the token

Never ask the user to paste the token into the chat. Have them enter it in the plugin settings, which keep it in the system's secure storage:

- Claude Code: run `/plugin`, open **viber-bot**, choose **Configure**, paste the token, then restart the session (or run `/plugin configure viber-bot@<marketplace>`).
- Hosts without plugin settings: the user creates the file named in `viber_get_status` (`inbox_dir`/.env) themselves, containing one line `VIBER_AUTH_TOKEN=<token>`, readable only by them (`chmod 600`).

## 3. Turn on receiving (optional, needed to read messages)

Viber delivers incoming messages only to a public HTTPS webhook. The connector runs a listener on `127.0.0.1` and makes it reachable in one of two ways:

- **Cloudflare quick tunnel (default, free, no account):** the user installs `cloudflared` (macOS: `brew install cloudflared`; Windows: `winget install Cloudflare.cloudflared`; Linux: Cloudflare's package) and restarts the session. The connector starts the tunnel and registers the webhook itself. The tunnel address changes each session.
- **Their own HTTPS URL:** set *Public webhook URL* in the plugin settings to an address with a trusted certificate that forwards to `http://127.0.0.1:<webhook port>` (for example a named Cloudflare Tunnel, a reverse proxy, or ngrok). Best when messages should be captured continuously.

Messages are received only while a Claude session with this plugin is running, unless the user's own URL forwards to an always-on copy of the connector.

## 4. Check

Call `viber_get_status` again. Healthy setup: `token_configured: true`, an `account` block with the bot's name, and `inbound.role` of `listener` (or `standby` when another Claude session on the same computer is already receiving). Share the bot's `chat_link` so the user can message their bot and see it arrive with `viber_list_conversations`.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `invalidAuthToken` | Token copied wrong or regenerated. Re-enter it in the plugin settings. |
| `receiverNotSubscribed` | That person has not messaged the bot (or unsubscribed). They must message it first. |
| `inbound.role: disabled`, cloudflared missing | Install cloudflared or set a public webhook URL, then `viber_reconnect_inbound`. |
| `inbound.role: error` with `invalidUrl` | Viber could not reach the URL over HTTPS. Check the tunnel or proxy, then `viber_reconnect_inbound`. |
| Port already in use by another program | Change *Local webhook port* in the plugin settings. |
