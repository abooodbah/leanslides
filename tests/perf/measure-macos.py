"""Start-up time and memory of the macOS host, on the repo's sample decks.

For each deck it launches LeanSlides RUNS times with --trace-timing and
--exit-after-render, and reads the host's timing lines:

  window visible       ms from process start to the window on screen
  first slide drawn    ms from process start to the reader's "rendered"
                       message (with no deck: "webview-ready", the start
                       page is ready)

On each launch, AFTER seconds after the first slide is drawn, it reads the
physical footprint (vmmap --summary) of the LeanSlides process and of every
WebKit process (com.apple.WebKit.*) that started after it, and adds them.

The decks: no deck, tests/hosts/fixtures/smoke.pptx,
docs/images/screenshot-source/community-garden-plan.pptx, and the 240-slide
large.pptx that tests/perf/make-perf-deck.py writes.

It prints the medians as a Markdown table, appends it to
$GITHUB_STEP_SUMMARY when that is set, and writes every launch to
artifacts/perf-macos/perf-macos.json. These are numbers from whatever
machine runs it; on a shared CI runner they change from run to run.

Usage: python3 -I tests/perf/measure-macos.py LeanSlides.app [RUNS] [AFTER]
"""

import json
import os
import queue
import re
import statistics
import subprocess
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "artifacts" / "perf-macos"
TIMING = re.compile(r"^LEANSLIDES_TIMING (\S+) (\d+)")
FOOTPRINT = re.compile(r"Physical footprint:\s+([\d.]+)([KMG])")
UNITS = {"K": 1 / 1024, "M": 1.0, "G": 1024.0}
EXIT_CHECKS = 11
EXIT_CHECK_SECONDS = 0.2


def webkit_processes():
    """{pid: short name} of every running WebKit process."""
    output = subprocess.run(["ps", "-axo", "pid=,comm="], capture_output=True, text=True).stdout
    found = {}
    for line in output.splitlines():
        parts = line.strip().split(None, 1)
        if len(parts) == 2 and "com.apple.WebKit" in parts[1]:
            found[int(parts[0])] = parts[1].rsplit("/", 1)[-1]
    return found


def webkit_pids():
    return set(webkit_processes())


def footprint_mb(pid):
    """The physical footprint in MB, or None when vmmap cannot read it."""
    result = subprocess.run(["vmmap", "--summary", str(pid)], capture_output=True, text=True)
    match = FOOTPRINT.search(result.stdout)
    if not match:
        return None
    return float(match.group(1)) * UNITS[match.group(2)]


def has_exited(pid):
    """Whether PID is gone, or goes within about two seconds.

    vmmap cannot read a process that is on its way out, and such a process
    can still be listed for a moment after that.
    """
    for check in range(EXIT_CHECKS):
        if check:
            time.sleep(EXIT_CHECK_SECONDS)
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return True
        except PermissionError:
            pass
    return False


def unread_names(names, readings, exited):
    """The processes whose missing reading makes a launch incomplete.

    Other programs on the runner start and stop WebKit processes too. One that
    exited before vmmap reached it is left out, as long as LeanSlides and each
    kind of WebKit process it uses were read. A process that is still running
    and cannot be read always counts.
    """
    unread = [names[pid] for pid, value in readings.items()
              if value is None and pid not in exited]
    read = {names[pid] for pid, value in readings.items() if value is not None}
    needed = ("LeanSlides", "com.apple.WebKit.GPU", "com.apple.WebKit.WebContent",
              "com.apple.WebKit.Networking")
    return unread + [name for name in needed if name not in read and name not in unread]


def launch(binary, deck, after, show=False):
    # With no deck there is no slide; the start page is ready at webview-ready.
    drawn = "rendered" if deck is not None else "webview-ready"
    before = webkit_pids()
    # The app is ended here once memory is read. --exit-after-render is only a
    # backstop: vmmap reads one process at a time, and an app that quit on
    # its own while the WebKit processes were still being read would leave
    # them unread.
    exit_ms = 60000
    arguments = [str(binary), "--trace-timing", f"--exit-after-render={exit_ms}"]
    if deck is not None:
        arguments += ["--", str(deck)]
    process = subprocess.Popen(arguments, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                               text=True, bufsize=1)
    events = {}
    lines = queue.Queue()
    # A reader thread keeps the pipe drained, so the host never waits on it.
    threading.Thread(target=lambda: [lines.put(line) for line in process.stdout],
                     daemon=True).start()
    deadline = time.monotonic() + 60
    memory = None
    processes = 0
    unread = []
    rendered_at = None
    while time.monotonic() < deadline and process.poll() is None:
        while not lines.empty():
            line = lines.get()
            match = TIMING.match(line)
            if show and match and rendered_at is None:
                print("  " + line.strip(), flush=True)
            if match and match.group(1) not in events:
                events[match.group(1)] = int(match.group(2))
                if match.group(1) == drawn:
                    rendered_at = time.monotonic()
        if rendered_at is not None and memory is None and time.monotonic() - rendered_at >= after:
            names = {pid: name for pid, name in webkit_processes().items() if pid not in before}
            names[process.pid] = "LeanSlides"
            readings = {pid: footprint_mb(pid) for pid in sorted(names)}
            values = [value for value in readings.values() if value is not None]
            memory = round(sum(values), 1) if values else None
            processes = len(values)
            exited = {pid for pid, value in readings.items() if value is None and has_exited(pid)}
            unread = unread_names(names, readings, exited)
            detail = ", ".join(f"{names[pid]} {'exited' if pid in exited else 'unread' if value is None else f'{value:.1f} MB'}"
                               for pid, value in readings.items())
            print(f"  {deck.name if deck is not None else 'no deck'}: {detail}", flush=True)
            process.terminate()
            break
        time.sleep(0.02)
    if process.poll() is None:
        process.kill()
    process.wait()
    time.sleep(0.1)
    while not lines.empty():
        match = TIMING.match(lines.get())
        if match and match.group(1) not in events:
            events[match.group(1)] = int(match.group(2))
    return {
        "windowVisibleMs": events.get("window-visible"),
        "renderedMs": events.get(drawn),
        "memoryMb": memory,
        "processes": processes,
        "unread": unread,
    }


def median(values):
    values = [value for value in values if value is not None]
    return statistics.median(values) if values else None


def main():
    if len(sys.argv) < 2:
        print(__doc__, file=sys.stderr)
        return 2
    binary = Path(sys.argv[1]) / "Contents" / "MacOS" / "LeanSlides"
    runs = int(sys.argv[2]) if len(sys.argv) > 2 else 5
    after = float(sys.argv[3]) if len(sys.argv) > 3 else 5.0
    OUT.mkdir(parents=True, exist_ok=True)
    large = OUT / "large.pptx"
    if not large.exists():
        subprocess.run([sys.executable, "-I", str(ROOT / "tests" / "perf" / "make-perf-deck.py"),
                        str(OUT)], check=True)
    decks = [
        ("no deck", None),
        ("smoke.pptx", ROOT / "tests" / "hosts" / "fixtures" / "smoke.pptx"),
        ("community-garden-plan.pptx",
         ROOT / "docs" / "images" / "screenshot-source" / "community-garden-plan.pptx"),
        ("large.pptx (240 slides)", large),
    ]
    machine = subprocess.run(["sysctl", "-n", "machdep.cpu.brand_string"], capture_output=True,
                             text=True).stdout.strip()
    system = subprocess.run(["sw_vers", "-productVersion"], capture_output=True,
                            text=True).stdout.strip()
    report = {"machine": machine, "macos": system, "runs": runs, "afterSeconds": after, "decks": []}
    failed = False
    for name, deck in decks:
        # One launch first so the first measured one does not pay for a cold
        # disk cache alone.
        launch(binary, deck, 0.5)
        launches = [launch(binary, deck, after) for _ in range(runs)]
        complete = [item for item in launches if item["renderedMs"] is not None and not item["unread"]]
        failed = failed or len(complete) != runs
        report["decks"].append({
            "deck": name,
            "launches": launches,
            "windowVisibleMs": median([item["windowVisibleMs"] for item in launches]),
            "renderedMs": median([item["renderedMs"] for item in launches]),
            "memoryMb": median([item["memoryMb"] for item in launches]),
            "processes": median([item["processes"] for item in launches]),
        })
    (OUT / "perf-macos.json").write_text(json.dumps(report, indent=2))

    def cell(value, unit):
        return "not measured" if value is None else f"{value:g} {unit}"

    lines = [
        f"macOS host start-up and memory, measured on the CI runner ({machine}, macOS {system}).",
        f"Medians of {runs} launches; memory is the physical footprint of LeanSlides and its "
        f"WebKit processes {after:g} s after the first slide is drawn (with no deck: after the "
        f"start page is ready). These are CI numbers, not numbers from a Mac in use.",
        "",
        "| Deck | Window visible | First slide drawn | Memory | Processes |",
        "| --- | --- | --- | --- | --- |",
    ]
    for row in report["decks"]:
        lines.append(f"| {row['deck']} | {cell(row['windowVisibleMs'], 'ms')} | "
                     f"{cell(row['renderedMs'], 'ms')} | {cell(row['memoryMb'], 'MB')} | "
                     f"{cell(row['processes'], '')} |")
    table = "\n".join(lines) + "\n"
    (OUT / "perf-macos.md").write_text(table)
    print(table)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as handle:
            handle.write(table)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
