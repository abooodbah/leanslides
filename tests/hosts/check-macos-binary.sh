#!/usr/bin/env bash
# Checks that each macOS executable given is universal (arm64 and x86_64)
# and that every slice runs on macOS 12 or later, the oldest release the
# macOS preview supports.
#
# Usage: tests/hosts/check-macos-binary.sh BINARY...
set -euo pipefail

if [[ $# -eq 0 ]]; then
  echo "usage: $0 BINARY..." >&2
  exit 2
fi

required_archs=(arm64 x86_64)
required_minos="12.0"
failed=0

for binary in "$@"; do
  before=$failed
  failed=0
  if [[ ! -f "$binary" ]]; then
    echo "FAIL $binary: no such file" >&2
    failed=1
    continue
  fi

  archs=$(lipo -archs "$binary")
  for arch in "${required_archs[@]}"; do
    if [[ " $archs " != *" $arch "* ]]; then
      echo "FAIL $binary: no $arch slice (has: $archs)" >&2
      failed=1
    fi
  done

  for arch in $archs; do
    # LC_BUILD_VERSION carries "minos X.Y" for the slice.
    minos=$(otool -arch "$arch" -l "$binary" |
      awk '$1 == "cmd" && $2 == "LC_BUILD_VERSION" { found = 1 }
           found && $1 == "minos" { print $2; exit }')
    if [[ "$minos" != "$required_minos" ]]; then
      echo "FAIL $binary ($arch): minos is '${minos:-missing}', expected $required_minos" >&2
      failed=1
    fi
  done

  if [[ $failed -eq 0 ]]; then
    echo "ok $binary: $archs, minos $required_minos"
  fi
  [[ $before -eq 0 ]] || failed=1
done

exit "$failed"
