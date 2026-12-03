"""Writes the PNGs that tests/visual/capture-macos.sh printed into a CI job
log back to files.

Usage: python3 -I tests/visual/decode-log-captures.py JOB_LOG OUT_DIR

GitHub prefixes each log line with a timestamp; it is dropped. Only names
made of letters, digits, '.', '_' and '-' are written.
"""

import base64
import re
import sys
from pathlib import Path

NAME = re.compile(r"^[A-Za-z0-9._-]+\.png$")
STAMP = re.compile(r"^\d{4}-\d\d-\d\dT[\d:.]+Z ")


def main():
    if len(sys.argv) != 3:
        print(__doc__, file=sys.stderr)
        return 2
    out = Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    name = None
    chunks = []
    written = 0
    for raw in Path(sys.argv[1]).read_text(errors="replace").splitlines():
        line = STAMP.sub("", raw).strip()
        if line.startswith("BEGIN CAPTURE "):
            candidate = line[len("BEGIN CAPTURE "):]
            name = candidate if NAME.match(candidate) else None
            chunks = []
        elif line.startswith("END CAPTURE ") and name is not None:
            (out / name).write_bytes(base64.b64decode("".join(chunks)))
            print(out / name)
            written += 1
            name = None
        elif name is not None:
            chunks.append(line)
    return 0 if written else 1


if __name__ == "__main__":
    sys.exit(main())
