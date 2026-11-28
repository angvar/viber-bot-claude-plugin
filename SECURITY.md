# Security

Please report vulnerabilities privately through GitHub: **Security > Report a vulnerability** on this repository. Do not open public issues for security problems.

You can expect an acknowledgement within 5 working days.

## Design notes

- The webhook listener binds to `127.0.0.1` only. Callbacks must carry a valid `X-Viber-Content-Signature` (HMAC-SHA256 of the raw body, keyed with the bot token, compared in constant time). The only unsigned call answered is Viber's `webhook` availability ping, which changes nothing.
- Request bodies are capped at 1 MB, with request and header timeouts.
- The bot token arrives only as the plugin's own setting (`CLAUDE_PLUGIN_OPTION_AUTH_TOKEN`), is never logged or returned by any tool, and is sent only to `chatapi.viber.com`. The test-only `VIBER_TEST_API_BASE` override accepts nothing but `http://127.0.0.1`.
- Helper programs (cloudflared, `open`/`xdg-open`, the clipboard tool) run without a shell and with a minimal, named environment that excludes the token.
- The server is a single file with no third-party runtime code.
- The inbox directory is `0700`, its files `0600`.
- Message content from Viber users is labelled as untrusted in tool results.
- `cloudflared` is started only when receiving is enabled and it is installed (or configured explicitly). It forwards to the loopback listener only.
