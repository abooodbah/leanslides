"""Start-up time and memory of two or more builds, taking turns.

    python3 -I tests/perf/compare_builds.py ROUNDS LABEL=APP [LABEL=APP ...]

APP is LeanSlides.exe on Windows and LeanSlides.app on macOS. Give the build
before a change, a second copy of that build, and the build after it. The two
copies are the same code, so how far they differ is the noise of the machine;
a change smaller than that shows nothing.

The builds take turns, and each is timed in every position equally often:
each round starts one build further on, and after a full turn the order runs
backwards for as many rounds. ROUNDS is rounded up to a multiple of twice the
number of builds.

Three measures, named before the work they were written for:

  1. process start to the first slide drawn, for the demo deck in
     docs/images/screenshot-source/ (the "rendered" line of --trace-timing);
  2. the same for the 240-slide deck that make-perf-deck.py writes;
  3. memory AFTER seconds after that slide, for the 240-slide deck: private
     bytes of LeanSlides and its WebView2 processes on Windows, the physical
     footprint of LeanSlides and its WebKit processes on macOS. A third of
     the rounds read it.

"rendered" is posted when the slide is in the page, before the browser has
painted it. On Windows further launches therefore watch the screen itself:
"slide on the screen" is the first capture in which the middle of the screen
looks as it does once all is still, but for the smoothing of the letters, which
Chromium changes from grey to colour a moment later; "all still" is after that.
Nothing in the app takes part in it.

The window and page-ready times are printed too, to show where a difference
comes from. Every launch goes to artifacts/perf-compare/compare.json. These
are numbers from the machine that ran it, not from a computer in use.
"""

import base64
import importlib.util
import json
import os
import platform
import queue
import re
import statistics
import struct
import subprocess
import sys
import threading
import time
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "artifacts" / "perf-compare"
TIMING = re.compile(r"^LEANSLIDES_TIMING (\S+) (\d+)")
AFTER = 5.0
STILL = 2000
WINDOWS = os.name == "nt"


def order(labels, round_number):
    """The builds in the order round ROUND_NUMBER (from 1) times them."""
    count = len(labels)
    turn, shift = divmod(round_number - 1, count)
    rotated = labels[shift:] + labels[:shift]
    return rotated[::-1] if turn % 2 else rotated


def full_rounds(rounds, count):
    """ROUNDS, rounded up so that every build is in every position equally."""
    block = 2 * count
    return max(1, -(-rounds // block)) * block


def windows_processes():
    """Every process: pid, parent, name, private bytes, command line."""
    command = ("Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,PrivatePageCount,CommandLine | "
               "Select-Object ProcessId,ParentProcessId,Name,PrivatePageCount,CommandLine | ConvertTo-Json -Compress")
    result = subprocess.run(["powershell", "-NoProfile", "-Command", command], capture_output=True)
    return json.loads(result.stdout.decode("utf-8", "replace"))


def wait_for_profile(seconds=30):
    """Waits until no WebView2 process still uses LeanSlides' profile folder."""
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if not any("\\LeanSlides\\WebView2" in (item["CommandLine"] or "") for item in windows_processes()):
            return
        time.sleep(0.3)


def windows_memory(root):
    """(MB of private bytes, processes) of ROOT and everything it started."""
    items = windows_processes()
    tree, grew = {root}, True
    while grew:
        more = {item["ProcessId"] for item in items if item["ParentProcessId"] in tree} - tree
        grew = bool(more)
        tree |= more
    found = [item for item in items if item["ProcessId"] in tree]
    return round(sum(item["PrivatePageCount"] for item in found) / 1048576, 1), len(found)


def settled(captures):
    """When the captures, (ms, checksum) each, first look as the last one does."""
    if not captures or all(mark == captures[-1][1] for _, mark in captures):
        return None
    first = len(captures) - 1
    while captures[first - 1][1] == captures[-1][1]:
        first -= 1
    return captures[first][0]


def alike(one, other, width, block=8, most=12):
    """Whether two pictures, 4 bytes a pixel, differ only in how letters are smoothed.

    The mean brightness of every BLOCK x BLOCK square may differ by MOST of 255.
    """
    stride = width * 4
    for top in range(0, len(one) // stride - block + 1, block):
        for left in range(0, stride - block * 4 + 1, block * 4):
            sums = [sum(sum(picture[(top + row) * stride + left + channel:(top + row) * stride + left + block * 4:4])
                        for row in range(block) for channel in range(3)) for picture in (one, other)]
            if abs(sums[0] - sums[1]) > most * block * block * 3:
                return False
    return True


class ScreenBand:
    """Checksums of the middle of the screen, where the slide is."""

    def __init__(self):
        import ctypes
        self.ctypes, handle = ctypes, ctypes.c_void_p
        self.user, self.gdi = ctypes.WinDLL("user32"), ctypes.WinDLL("gdi32")
        for function in (self.user.GetDC, self.gdi.CreateCompatibleDC, self.gdi.CreateCompatibleBitmap, self.gdi.SelectObject):
            function.restype = handle
        width, height = self.user.GetSystemMetrics(0), self.user.GetSystemMetrics(1)
        self.left, self.top = width * 2 // 5, height * 2 // 5
        self.width, self.height = width // 4, height // 4
        self.screen = handle(self.user.GetDC(None))
        self.memory = handle(self.gdi.CreateCompatibleDC(self.screen))
        self.bitmap = handle(self.gdi.CreateCompatibleBitmap(self.screen, self.width, self.height))
        self.gdi.SelectObject(self.memory, self.bitmap)
        self.bits = ctypes.create_string_buffer(self.width * self.height * 4)

    def picture(self):
        """The last capture as a PNG at half size."""
        def chunk(kind, data):
            return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
        raw, stride, rows = self.bits.raw, self.width * 4, []
        for top in range(0, self.height, 2):
            line = raw[top * stride:(top + 1) * stride]
            rows.append(b"\0" + b"".join(line[x + 2:x + 3] + line[x + 1:x + 2] + line[x:x + 1] for x in range(0, stride, 8)))
        header = struct.pack(">IIBBBBB", len(range(0, stride, 8)), len(rows), 8, 2, 0, 0, 0)
        return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(b"".join(rows), 9)) +
                chunk(b"IEND", b""))

    def checksum(self):
        copied = self.gdi.BitBlt(self.memory, 0, 0, self.width, self.height, self.screen, self.left, self.top, 0x00CC0020)
        read = self.gdi.GetBitmapBits(self.bitmap, len(self.bits), self.bits)
        return zlib.crc32(self.bits.raw) if copied and read else None


def seen_windows(binary, deck, pictures=None):
    """Ms from starting BINARY to its slide being on the screen, and the changes seen.

    PICTURES, when given, gets one PNG for every checksum not in it yet.
    """
    wait_for_profile()
    band = ScreenBand()
    data = OUT / "data"
    data.mkdir(exist_ok=True)
    (data / "places.txt").write_text(full_store(), newline="\n")
    captures, raw = [], {}
    begun = time.perf_counter()
    process = subprocess.Popen([str(binary), "--trace-timing", f"--exit-after-render={STILL + 1000}", "--", str(deck)], stdout=subprocess.PIPE, text=True,
                               stderr=subprocess.DEVNULL, env=dict(os.environ, LEANSLIDES_TEST_DATA_DIR=str(data)))
    rendered = threading.Event()
    threading.Thread(target=lambda: [rendered.set() for line in process.stdout if " rendered " in line], daemon=True).start()
    # Watch until STILL ms after the app says the slide is there, so that the
    # last capture is the slide however slow the machine is.
    until = None
    while (until is None or time.perf_counter() < until) and time.perf_counter() - begun < 60 and process.poll() is None:
        at = round((time.perf_counter() - begun) * 1000)
        captures.append((at, band.checksum()))
        raw.setdefault(captures[-1][1], band.bits.raw)
        if pictures is not None and captures[-1][1] not in pictures:
            pictures[captures[-1][1]] = band.picture()
        if until is None and rendered.is_set():
            until = time.perf_counter() + STILL / 1000
        time.sleep(0.002)
    try:
        process.wait(30)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()
    changes = [item for number, item in enumerate(captures) if number == 0 or captures[number - 1][1] != item[1]]
    last = captures[-1][1]
    same = {mark for mark in raw if mark == last or alike(raw[mark], raw[last], band.width)}
    seen = settled([(at, last if mark in same else mark) for at, mark in captures])
    return seen, settled(captures), len(captures), changes


def full_store():
    """places.txt with as many decks as it holds, none of them measured."""
    return "".join(f"{number:016x}\t{number + 5000:016x}\t7\t1700000000\n" for number in range(1000))


def launch_windows(binary, deck, memory, show=False):
    wait_for_profile()
    stay = int(AFTER * 1000) + 6000 if memory else 700
    # A build that remembers places reads and searches a full store, and does
    # not touch that of the person running this.
    data = OUT / "data"
    data.mkdir(exist_ok=True)
    (data / "places.txt").write_text(full_store(), newline="\n")
    process = subprocess.Popen([str(binary), "--trace-timing", f"--exit-after-render={stay}", "--", str(deck)],
                               stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                               env=dict(os.environ, LEANSLIDES_TEST_DATA_DIR=str(data)))
    events, lines = {}, queue.Queue()
    threading.Thread(target=lambda: [lines.put(line) for line in process.stdout], daemon=True).start()
    deadline = time.monotonic() + 60
    rendered_at, used, processes = None, None, 0
    while time.monotonic() < deadline and process.poll() is None:
        try:
            line = lines.get(timeout=0.05)
            match = TIMING.match(line)
            if show and match and "rendered" not in events:
                print("  " + line.strip(), flush=True)
        except queue.Empty:
            match = None
        if match and match.group(1) not in events:
            events[match.group(1)] = int(match.group(2))
            if match.group(1) == "rendered":
                rendered_at = time.monotonic()
        if memory and used is None and rendered_at is not None and time.monotonic() - rendered_at >= AFTER:
            used, processes = windows_memory(process.pid)
    if process.poll() is None:
        process.kill()
    process.wait()
    return {"startMs": events.get("process-start"), "windowVisibleMs": events.get("window-visible"),
            "controllerMs": events.get("controller-ready"), "readyMs": events.get("webview-ready"),
            "renderedMs": events.get("rendered"), "memoryMb": used, "processes": processes or None}


def launch_macos(binary, deck, memory, show=False):
    subprocess.run(["defaults", "write", "io.github.abooodbah.LeanSlides", "LeanSlidesPlaces", "-string",
                    full_store()], check=True)
    spec = importlib.util.spec_from_file_location("measure_macos", ROOT / "tests" / "perf" / "measure-macos.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    found = module.launch(binary / "Contents" / "MacOS" / "LeanSlides", deck, AFTER if memory else 0.3, show)
    if not memory or found["unread"]:
        found["memoryMb"] = None
    return found


def cell(values):
    values = [value for value in values if value is not None]
    if not values:
        return "not measured"
    return f"{statistics.median(values):g} ({min(values):g} to {max(values):g}, n={len(values)})"


def main():
    if len(sys.argv) < 4:
        print(__doc__, file=sys.stderr)
        return 2
    builds = dict(argument.split("=", 1) for argument in sys.argv[2:])
    builds = {label: Path(path).resolve() for label, path in builds.items()}
    labels = list(builds)
    rounds = full_rounds(int(sys.argv[1]), len(labels))
    launch = launch_windows if WINDOWS else launch_macos
    OUT.mkdir(parents=True, exist_ok=True)
    large = OUT / "large.pptx"
    if not large.exists():
        subprocess.run([sys.executable, "-I", str(ROOT / "tests" / "perf" / "make-perf-deck.py"), str(OUT)], check=True)
    decks = {"demo deck": ROOT / "docs" / "images" / "screenshot-source" / "community-garden-plan.pptx",
             "240 slides": large}
    launches = []
    for deck, path in decks.items():
        for label in labels:
            launch(builds[label], path, False)  # one untimed start each
        for number in range(1, rounds + 1):
            for position, label in enumerate(order(labels, number), 1):
                memory = deck == "240 slides" and number % 3 == 1
                found = launch(builds[label], path, memory, show=number <= 2)
                launches.append(dict(found, deck=deck, round=number, position=position, build=label))
                print(f"{deck} round {number} {label} (timed {position} of {len(labels)}): window "
                      f"{found['windowVisibleMs']} ms, first slide {found['renderedMs']} ms, memory {found['memoryMb']} MB", flush=True)
        pictures = {}
        if WINDOWS:
            # Untimed, for a person to see what each checksum below stands for.
            for label in labels:
                seen_windows(builds[label], path, pictures)
            for mark, picture in pictures.items():
                print(f"BAND {deck[:4].strip()}-{mark or 0:08x} {base64.b64encode(picture).decode()}", flush=True)
        for number in range(1, rounds + 1 if WINDOWS else 1):
            for label in order(labels, number):
                seen, still, count, changes = seen_windows(builds[label], path)
                launches.append({"deck": deck, "round": number, "build": label, "seenMs": seen, "stillMs": still, "screen": True})
                print(f"{deck} screen round {number} {label}: slide on the screen {seen} ms, all still {still} ms, {count} captures, changes at "
                      f"{', '.join(f'{at} {mark:08x}' if mark is not None else f'{at} none' for at, mark in changes)}", flush=True)
    (OUT / "compare.json").write_text(json.dumps({"machine": platform.processor(), "system": platform.platform(),
                                                  "rounds": rounds, "launches": launches}, indent=1))
    lines = [f"LeanSlides on a CI runner ({platform.platform()}): medians (lowest to highest) of {rounds} rounds, "
             "every build timed in every position.", "",
             "| | " + " | ".join(labels) + " |", "| --- |" + " ---: |" * len(labels)]
    for deck in decks:
        for title, key in (("process started, ms", "startMs"), ("window visible, ms", "windowVisibleMs"),
                           ("browser ready, ms", "controllerMs"), ("page ready, ms", "readyMs"),
                           ("first slide drawn, ms", "renderedMs"),
                           ("slide on the screen, ms", "seenMs"), ("all still, ms", "stillMs"),
                           ("memory, MB", "memoryMb"), ("processes", "processes")):
            cells = [cell([item.get(key) for item in launches if item["deck"] == deck and item["build"] == label])
                     for label in labels]
            if any(value != "not measured" for value in cells):
                lines.append(f"| {deck}: {title} | " + " | ".join(cells) + " |")
    table = "\n".join(lines) + "\n"
    (OUT / "compare.md").write_text(table)
    print(table)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as handle:
            handle.write(table)
    return 0 if all(item["renderedMs"] is not None for item in launches if not item.get("screen")) else 1


if __name__ == "__main__":
    sys.exit(main())
