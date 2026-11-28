# Changelog

## 0.2.0 - 2026-11-28

Reworked for the Claude plugin directory.

- Renamed to **connector-for-viber**, published by AVSec Advisory. The marketplace is now `avsec-plugins`.
- The plugin lives in `plugin/`; build and test files stay outside it.
- The server has no runtime dependencies (its own small MCP layer) and is 57 KiB instead of 1.3 MB.
- Reads only its own settings (`CLAUDE_PLUGIN_OPTION_*`, `CLAUDE_PLUGIN_DATA`). The `.env` fallback is gone.
- Helper programs get a minimal environment without the token.
- Added an icon, and tests for argument validation and token isolation.

## 0.1.0 - 2026-11-28

First release.

- 14 tools: status, conversations, read and mark read, send text, media, location and contact, broadcast, user details, online status, reconnect inbound, remove webhook.
- Signed loopback webhook listener with a local inbox, retention and dedupe.
- Automatic Cloudflare quick tunnel, or your own HTTPS URL.
- Personal accounts: `viber_share_draft` opens Viber's share dialog with Claude's draft (no token needed); the user sends.
- `setup`, `inbox` and `personal` skills.
