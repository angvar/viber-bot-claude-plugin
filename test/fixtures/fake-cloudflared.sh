#!/bin/sh
# Stand-in for `cloudflared tunnel --url ...` used by the tests: prints a quick
# tunnel URL the way cloudflared does, then stays running until killed.
echo "INF Requesting new quick Tunnel on trycloudflare.com..." >&2
echo "INF |  https://fake-tunnel-test.trycloudflare.com  |" >&2
echo "args: $*" > "${FAKE_CLOUDFLARED_LOG:-/dev/null}"
exec sleep 600
