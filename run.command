#!/bin/sh
PATH="/opt/homebrew/bin:/usr/local/bin:${PATH:-/usr/bin:/bin}"
exec python3 "$(dirname "$0")/serve.py" "$@"
