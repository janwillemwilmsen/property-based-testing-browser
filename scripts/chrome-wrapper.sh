#!/bin/bash
# Bombadil launches whatever CHROME points at and waits for
# "DevTools listening on ..." on that process's stderr. Headed Chrome on
# Xvfb never prints that line unless it uses the X11 ozone platform and
# skips the first-run dialog, which otherwise sits forever with no window
# manager to click through. exec keeps Chrome as the process Bombadil spawned.
chrome="${BENCH_CHROME_BIN:-google-chrome-stable}"
headed=1
for arg in "$@"; do
  case "$arg" in
    --headless|--headless=*) headed=0 ;;
  esac
done
if [ "$headed" = 1 ]; then
  exec "$chrome" --ozone-platform=x11 --disable-gpu --no-first-run --no-default-browser-check "$@"
else
  exec "$chrome" "$@"
fi
