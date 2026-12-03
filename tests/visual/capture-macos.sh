#!/usr/bin/env bash
# Captures the macOS host showing a deck, from the real LeanSlides on
# WKWebView, once in the light theme and once in the dark. The launch waits
# for the reader's rendered message (--trace-timing), then captures the
# screen. The theme is set with `defaults write` before each launch and
# restored afterwards.
#
# GitHub's artifact downloads go through a storage host that some
# environments cannot reach, so the script also prints each capture,
# scaled down, as base64 between BEGIN/END lines in the job log;
# tests/visual/decode-log-captures.py turns a saved log back into PNGs.
#
# Usage: tests/visual/capture-macos.sh LeanSlides.app OUT_DIR [DECK]
set -euo pipefail

app=${1:?usage: $0 LeanSlides.app OUT_DIR [DECK]}
out=${2:?usage: $0 LeanSlides.app OUT_DIR [DECK]}
deck=${3:-docs/images/screenshot-source/community-garden-plan.pptx}
binary="$app/Contents/MacOS/LeanSlides"
domain=io.github.abooodbah.LeanSlides
deck=$(cd "$(dirname "$deck")" && pwd)/$(basename "$deck")
mkdir -p "$out"

saved_theme=$(defaults read "$domain" LeanSlidesTheme 2>/dev/null || true)
restore() {
  if [[ -n $saved_theme ]]; then
    defaults write "$domain" LeanSlidesTheme "$saved_theme"
  else
    defaults delete "$domain" LeanSlidesTheme 2>/dev/null || true
  fi
}
trap restore EXIT

count=0
for theme in light dark; do
  defaults write "$domain" LeanSlidesTheme "$theme"
  name="$(basename "$deck" .pptx)--$theme"
  log=$(mktemp)
  "$binary" --trace-timing --exit-after-render=4000 -- "$deck" > "$log" 2>&1 &
  pid=$!
  for _ in $(seq 1 300); do
    grep -q '^LEANSLIDES_TIMING rendered ' "$log" && break
    sleep 0.1
  done
  if grep -q '^LEANSLIDES_TIMING rendered ' "$log"; then
    # Thumbnails and fonts settle after the first slide is drawn.
    sleep 1.5
    screencapture -x -o "$out/$name.png"
    count=$((count + 1))
    small="$out/$name.small.png"
    sips -Z 1280 "$out/$name.png" --out "$small" > /dev/null
    echo "BEGIN CAPTURE $name.png"
    base64 < "$small" | fold -w 76
    echo "END CAPTURE $name.png"
    rm -f "$small"
  else
    echo "$name: no rendered message" >&2
    tail -5 "$log" >&2
  fi
  wait "$pid" 2>/dev/null || true
  rm -f "$log"
done

echo "$count macOS capture(s) in $out"
[[ $count -eq 2 ]]
