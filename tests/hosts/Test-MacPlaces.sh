#!/usr/bin/env bash
# Reopens decks in the real macOS app and checks the slide each one opens on
# (docs/HOST.md, "Reading positions"), as Test-Places.ps1 does on Windows.
# The places live in the app's settings, which this script puts back as they
# were.
#
# Usage: tests/hosts/Test-MacPlaces.sh LeanSlides.app leanslides-inspect
set -uo pipefail

app=${1:?usage: $0 LeanSlides.app leanslides-inspect}
inspect=${2:?usage: $0 LeanSlides.app leanslides-inspect}
binary="$app/Contents/MacOS/LeanSlides"
sample="$(cd "$(dirname "$0")/../.." && pwd)/docs/images/screenshot-source/community-garden-plan.pptx"
domain=io.github.abooodbah.LeanSlides
setting=LeanSlidesPlaces
work=$(mktemp -d)
failures=0
saved=$(defaults read "$domain" "$setting" 2>/dev/null || true)
restore() {
  if [[ -n $saved ]]; then defaults write "$domain" "$setting" -string "$saved"
  else defaults delete "$domain" "$setting" 2>/dev/null; fi
  rm -rf "$work"
}
trap restore EXIT

deck="$work/talk.pptx"
cp "$sample" "$deck"
before=$(shasum "$deck")
IFS=$'\t' read -r content name <<< "$("$inspect" --place-keys "$deck")"
other=$'1111111111111111\t-\t1\t1900000000'

# open_deck DECK [STAY_MS] [kill]: the slides drawn, in order.
open_deck() {
  local path=$1 stay=${2:-1500} how=${3:-} log="$work/log" pid
  local flag=$stay
  [[ $how == kill ]] && flag=60000
  "$binary" --trace-timing "--exit-after-render=$flag" -- "$path" > "$log" 2>/dev/null &
  pid=$!
  for _ in $(seq 1 300); do
    grep -q '^LEANSLIDES_TIMING rendered' "$log" && break
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.2
  done
  if [[ $how == kill ]]; then sleep "$(echo "$stay / 1000" | bc -l)"; kill -9 "$pid"; fi
  for _ in $(seq 1 75); do kill -0 "$pid" 2>/dev/null || break; sleep 0.2; done
  kill -9 "$pid" 2>/dev/null
  wait "$pid" 2>/dev/null
  sed -nE 's/^LEANSLIDES_TIMING rendered [0-9]+ .*slide=([0-9]+).*/\1/p' "$log" | paste -sd' ' -
}

check() { # name actual expected
  if [[ $2 == "$3" ]]; then echo "ok $1"
  else echo "FAIL $1: expected '$3', got '$2'" >&2; failures=$((failures + 1)); fi
}

set_places() { defaults write "$domain" "$setting" -string "$1"; }
last_place() { defaults read "$domain" "$setting" 2>/dev/null | grep -v '^$' | tail -1 | cut -f1-3 | tr '\t' ' '; }

defaults delete "$domain" "$setting" 2>/dev/null
check "a deck not seen before opens on its first slide" "$(open_deck "$deck")" 0
check "and leaves nothing behind until another slide is shown" "$(last_place)" ""

mine="$content"$'\t'"$name"$'\t3\t1800000000'
set_places "$mine"$'\n'"$other"$'\n'
check "a deck reopens on the slide it was left on, and draws no other first" "$(open_deck "$deck")" 3
check "its place is then the newest one" "$(last_place)" "$content $name 3"

set_places "$mine"$'\n'"$other"$'\n'
check "a deck closed at once" "$(open_deck "$deck" 0)" 3
check "still has its place saved" "$(last_place)" "$content $name 3"

set_places "$mine"$'\n'"$other"$'\n'
check "a deck in an app that is ended by force" "$(open_deck "$deck" 1500 kill)" 3
check "has its place saved by then" "$(last_place)" "$content $name 3"

mkdir "$work/other folder"
cp "$deck" "$work/other folder/renamed.pptx"
set_places "$mine"$'\n'
check "a moved and renamed deck keeps its place" "$(open_deck "$work/other folder/renamed.pptx")" 3

set_places $'2222222222222222\t'"$name"$'\t1\t1800000000\n'
check "an edited deck opens near where it was left" "$(open_deck "$deck")" 1

set_places "$content"$'\t'"$name"$'\t40\t1800000000\n'
check "a place past the end opens the last slide" "$(open_deck "$deck")" 4

set_places $'junk\t\t\nmore junk'
check "a damaged setting does not stop a deck from opening" "$(open_deck "$deck")" 0
defaults write "$domain" "$setting" -array one two
check "nor does one of another type" "$(open_deck "$deck")" 0

check "the deck itself was not written to" "$(shasum "$deck")" "$before"
exit $(( failures > 0 ))
