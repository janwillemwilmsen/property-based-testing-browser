#!/bin/bash
# Bombadil launches whatever CHROME points at and reads that process's stderr
# for "DevTools listening on ...". exec keeps Chrome as that process.
# BENCH_USER_AGENT is Chrome's --user-agent flag. A User-Agent HTTP header
# does not change navigator.userAgent; this flag does.
# Headed Chrome on Linux/Xvfb also needs the X11 ozone platform and must skip
# the first-run dialog, or it never prints the DevTools banner.
chrome="${BENCH_CHROME_BIN:-google-chrome-stable}"
ua="${BENCH_USER_AGENT:-}"
headed=1
for arg in "$@"; do
  case "$arg" in
    --headless|--headless=*) headed=0 ;;
  esac
done
extra=()
if [ -n "$ua" ]; then
  extra+=(--user-agent="$ua")
fi
if [ "$headed" = 1 ] && [ "$(uname -s)" = "Linux" ]; then
  extra+=(--ozone-platform=x11 --disable-gpu --no-first-run --no-default-browser-check)
fi
exec "$chrome" "${extra[@]}" "$@"
