#!/bin/sh
# Stand-in for `open <url>`: records the URL instead of launching Viber.
printf '%s\n' "$1" >> "$FAKE_LOG_DIR/open.log"
