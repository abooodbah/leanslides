"""Watches the network while the macOS host shows decks, as
tests/hosts/Observe-Network.ps1 does on Windows (docs/HOST.md, "Network").

For each case it launches LeanSlides.app's binary with one deck (or none),
watches for a few seconds, then ends it. Two things are watched:

  1. A TCP listener on 127.0.0.1:47913. network.pptm (written by
     tests/hosts/fixtures/make-network-fixtures.py) points every outside
     reference a deck can hold at it: linked pictures, a linked picture
     fill, an external picture, a linked video, a linked OLE object, a
     linked background, and hyperlinks on a slide and in the notes.
  2. Every internet socket (lsof -i) of the LeanSlides process and of each
     WebKit process (com.apple.WebKit.*) that started after it, read again
     as soon as the previous read returns. The largest gap between two
     reads is in the result.

A case fails if the listener gets a connection or if any of those
processes holds an internet socket.

Usage: python3 -I tests/hosts/observe-network-macos.py LeanSlides.app [SECONDS]
"""

import json
import os
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PORT = 47913


def webkit_pids():
    output = subprocess.run(["ps", "-axo", "pid=,comm="], capture_output=True, text=True).stdout
    pids = set()
    for line in output.splitlines():
        parts = line.strip().split(None, 1)
        if len(parts) == 2 and "com.apple.WebKit" in parts[1]:
            pids.add(int(parts[0]))
    return pids


def sockets_of(pids):
    if not pids:
        return []
    result = subprocess.run(
        ["lsof", "-nP", "-a", "-i", "-p", ",".join(str(pid) for pid in sorted(pids))],
        capture_output=True, text=True)
    lines = result.stdout.splitlines()
    return lines[1:] if lines else []


def main():
    if len(sys.argv) < 2:
        print(__doc__, file=sys.stderr)
        return 2
    binary = Path(sys.argv[1]) / "Contents" / "MacOS" / "LeanSlides"
    seconds = float(sys.argv[2]) if len(sys.argv) > 2 else 8.0
    if not os.access(binary, os.X_OK):
        print(f"FAIL: {binary} is missing or not executable", file=sys.stderr)
        return 1

    fixtures = ROOT / "tests" / "hosts" / "fixtures"
    cases = [
        ("no deck", None),
        ("smoke", fixtures / "smoke.pptx"),
        ("network", fixtures / "network.pptm"),
        ("sample", ROOT / "docs" / "images" / "screenshot-source" / "community-garden-plan.pptx"),
    ]

    connections = []
    listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    listener.bind(("127.0.0.1", PORT))
    listener.listen(16)
    listener.settimeout(0.2)
    current = {"case": None}
    stop = threading.Event()

    def accept():
        while not stop.is_set():
            try:
                client, address = listener.accept()
            except socket.timeout:
                continue
            except OSError:
                return
            connections.append({"case": current["case"], "from": f"{address[0]}:{address[1]}"})
            client.close()

    thread = threading.Thread(target=accept, daemon=True)
    thread.start()

    results = []
    failed = False
    for name, deck in cases:
        current["case"] = name
        before = webkit_pids()
        arguments = [str(binary)]
        if deck is not None:
            arguments += ["--", str(deck)]
        process = subprocess.Popen(arguments, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        seen = []
        watched = set()
        reads = 0
        largest_gap = 0.0
        last = time.monotonic()
        deadline = last + seconds
        while time.monotonic() < deadline and process.poll() is None:
            pids = {process.pid} | (webkit_pids() - before)
            watched |= pids
            for line in sockets_of(pids):
                if line not in seen:
                    seen.append(line)
            reads += 1
            now = time.monotonic()
            largest_gap = max(largest_gap, now - last)
            last = now
        exited_early = process.poll() is not None
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
        time.sleep(0.5)
        hits = [c for c in connections if c["case"] == name]
        ok = not seen and not hits and not exited_early and reads > 0
        failed = failed or not ok
        results.append({
            "case": name,
            "ok": ok,
            "listenerConnections": hits,
            "sockets": seen,
            "processesWatched": len(watched),
            "reads": reads,
            "largestGapMs": round(largest_gap * 1000),
            "exitedEarly": exited_early,
        })
        print(f"{'ok' if ok else 'FAIL'} {name}: {len(hits)} listener connection(s), "
              f"{len(seen)} socket(s), {len(watched)} process(es) watched, {reads} reads, "
              f"largest gap {round(largest_gap * 1000)} ms"
              + (", exited early" if exited_early else ""))
        for line in seen:
            print(f"    {line}")

    stop.set()
    listener.close()
    thread.join(timeout=2)
    out = ROOT / "artifacts" / "network-macos"
    out.mkdir(parents=True, exist_ok=True)
    (out / "network-macos.json").write_text(json.dumps({"seconds": seconds, "cases": results}, indent=2))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
