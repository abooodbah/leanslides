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

check() {
  local name=$1 deck=$2 wanted=$3
  local log status
  log=$(mktemp)
  run_with_timeout 40 "$binary" --smoke-test "$deck" > "$log" 2>&1
  status=$?
  if [[ $wanted == pass && $status -eq 0 ]] && grep -q 'smoke: PASS' "$log"; then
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

exit $(( failures > 0 ))
