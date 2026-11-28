#!/bin/sh
# Stand-in for `pbcopy`: records stdin instead of touching the real clipboard.
cat > "$FAKE_LOG_DIR/clipboard.log"
