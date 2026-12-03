#!/usr/bin/env bash
# The macOS preview ZIP as a person downloads it. Unzips it into a fresh
# folder, checks the ad-hoc signature deeply and strictly, the hardened
# runtime, both architectures and macOS 12, the Info.plist, the .sha256 and
# the .metadata.json, then runs --smoke-test from the unzipped app (the
# runner's own architecture slice).
#
# Usage: tests/hosts/Test-MacPackage.sh release/LeanSlides-v0.2.0-macos-universal-preview.zip VERSION
set -euo pipefail

if [[ $# -ne 2 ]]; then
  echo "Usage: Test-MacPackage.sh <package.zip> <version>" >&2
  exit 2
fi
archive=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
version=$2
root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

name=$(basename "$archive")
[[ $name == "LeanSlides-v${version}-macos-universal-preview.zip" ]] ||
  { echo "Unexpected package name: $name" >&2; exit 1; }

# The checksum file names the ZIP and matches it.
( cd "$(dirname "$archive")" && shasum -a 256 -c "$name.sha256" )

# The metadata says what the package is, and that it is not trusted.
digest=$(shasum -a 256 "$archive" | awk '{print $1}')
jq -e --arg version "$version" --arg artifact "$name" --arg digest "$digest" '
  .schemaVersion == 1 and
  .product == "LeanSlides" and
  .version == $version and
  .platform == "macOS" and
  .releaseChannel == "preview" and
  .architectures == ["arm64", "x86_64"] and
  .artifact.file == $artifact and
  .artifact.sha256 == $digest and
  .signing.mode == "ad-hoc" and
  .signing.developerID == false and
  .signing.hardenedRuntime == true and
  .signing.trustedPublisher == false and
  .notarization.status == "not-attempted" and
  .notarization.ticketStapled == false and
  .publicDistributionReady == false
' "$archive.metadata.json" > /dev/null || { echo "The metadata does not describe the package." >&2; exit 1; }

ditto -x -k "$archive" "$work"
entries=$(find "$work" -mindepth 1 -maxdepth 1 | wc -l | tr -d ' ')
app="$work/LeanSlides.app"
[[ -d $app && $entries -eq 1 ]] || { echo "The ZIP must hold LeanSlides.app alone." >&2; exit 1; }

codesign --verify --deep --strict --verbose=2 "$app"
details=$(codesign --display --verbose=4 "$app" 2>&1)
grep -q 'Signature=adhoc' <<< "$details" || { echo "The app is not ad-hoc signed." >&2; exit 1; }
grep -Eq 'flags=0x[0-9a-f]*\(.*runtime' <<< "$details" || { echo "The hardened runtime is off." >&2; exit 1; }
[[ -z $(xattr -r "$app") ]] || { echo "The app carries extended attributes." >&2; exit 1; }

bash "$root/tests/hosts/check-macos-binary.sh" "$app/Contents/MacOS/LeanSlides"
python3 -I "$root/tests/hosts/check-macos-plist.py" "$app"
[[ $(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist") == "$version" ]] ||
  { echo "The app's version is not $version." >&2; exit 1; }
[[ -f "$app/Contents/Resources/LeanSlides.icns" ]] || { echo "The app has no icon." >&2; exit 1; }
[[ -f "$app/Contents/Resources/assets/reader.html" ]] || { echo "The reader is missing." >&2; exit 1; }

output=$("$app/Contents/MacOS/LeanSlides" --smoke-test "$root/tests/hosts/fixtures/smoke.pptx" 2>&1) || {
  echo "$output" | tail -20; echo "The unzipped app failed its smoke test." >&2; exit 1; }
echo "$output" | tail -1
echo "LeanSlides macOS package check passed: checksum, metadata, signature, both architectures, and smoke from the ZIP."
