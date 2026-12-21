#!/usr/bin/env bash
# Smoke-tests the macOS host, as ctest does for the Windows host
# (docs/HOST.md, "Smoke test contract"):
#
#   smoke.pptx     --smoke-test must pass: the first slide is drawn with
#                  text, details.json counts every slide and holds a note,
#                  slide 2's picture loads, three addresses the host must
#                  refuse answer 404, nothing came from outside the app
#                  origin, and the Content Security Policy reported nothing.
#   fallback.odp   --smoke-test must fail: a file the reader does not show
#                  is never reported as drawn.
#   ja, zh-CN, ru  smoke.pptx with LEANSLIDES_SMOKE_LANGUAGE: the page is in
#                  that language and the Open button is translated.
#   walk           smoke.pptx with LEANSLIDES_SMOKE_WALK=1: the host sends
#                  real key events (NSEvent) to the window. Command+Return
#                  puts the window in full screen and the page in the show,
#                  Esc brings both back, and Command+Shift+C puts slide 1's
#                  text on the pasteboard.
#   tabs           smoke.pptx with LEANSLIDES_SMOKE_SECOND naming a second
#                  deck: both decks open as tabs of one window.
#   editor         the host names PowerPoint, Keynote, or neither, matching
#                  what /Applications holds.
#
# Usage: tests/hosts/Test-MacHost.sh path/to/LeanSlides.app
set -uo pipefail

app=${1:?usage: $0 LeanSlides.app}
binary="$app/Contents/MacOS/LeanSlides"
fixtures="$(cd "$(dirname "$0")" && pwd)/fixtures"
failures=0

if [[ ! -x "$binary" ]]; then
  echo "FAIL: $binary is missing or not executable" >&2
  exit 1
fi

run_with_timeout() {
  local seconds=$1
  shift
  "$@" &
  local pid=$!
  ( sleep "$seconds"; kill -9 "$pid" 2>/dev/null ) &
  local watchdog=$!
  wait "$pid"
  local status=$?
  kill "$watchdog" 2>/dev/null
  wait "$watchdog" 2>/dev/null
  return "$status"
}

# check NAME DECK pass|fail [PATTERN] [ENV=VALUE ...]: a pass must also
# print PATTERN (an extended regular expression) on its smoke line.
check() {
  local name=$1 deck=$2 wanted=$3 pattern=${4:-}
  shift 3
  [[ $# -gt 0 ]] && shift
  local log status
  log=$(mktemp)
  run_with_timeout 60 env "$@" "$binary" --smoke-test "$deck" > "$log" 2>&1
  status=$?
  if [[ $wanted == pass && $status -eq 0 ]] && grep -q 'smoke: PASS' "$log" &&
     { [[ -z $pattern ]] || grep 'smoke: PASS' "$log" | grep -Eq -- "$pattern"; }; then
    echo "ok $name: $(grep 'smoke:' "$log" | tail -1)"
  elif [[ $wanted == fail && $status -ne 0 ]] && grep -q 'smoke: FAIL' "$log"; then
    echo "ok $name (fails as it must): $(grep 'smoke:' "$log" | tail -1)"
  else
    echo "FAIL $name: exit $status, wanted $wanted" >&2
    tail -20 "$log" >&2
    failures=$((failures + 1))
  fi
  rm -f "$log"
}

check smoke "$fixtures/smoke.pptx" pass
check fallback "$fixtures/fallback.odp" fail
check japanese "$fixtures/smoke.pptx" pass '"lang":"ja"' LEANSLIDES_SMOKE_LANGUAGE=ja
check chinese "$fixtures/smoke.pptx" pass '"lang":"zh-CN"' LEANSLIDES_SMOKE_LANGUAGE=zh-CN
check russian "$fixtures/smoke.pptx" pass '"lang":"ru"' LEANSLIDES_SMOKE_LANGUAGE=ru
check walk "$fixtures/smoke.pptx" pass 'walk=fullscreen,windowed,copied' LEANSLIDES_SMOKE_WALK=1
check tabs "$fixtures/smoke.pptx" pass 'tabs=2' \
  "LEANSLIDES_SMOKE_SECOND=$(cd "$fixtures/../../.." && pwd)/docs/images/screenshot-source/community-garden-plan.pptx"

# The editor the host names must match what is installed.
if [[ -d "/Applications/Microsoft PowerPoint.app" ]]; then
  editor=powerpoint
elif [[ -d "/Applications/Keynote.app" ]]; then
  editor=keynote
else
  editor=none
fi
check editor "$fixtures/smoke.pptx" pass "editor=$editor"

exit $(( failures > 0 ))
