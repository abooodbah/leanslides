# Start-up time and memory on Windows

`Measure-Performance.ps1` launches the built `LeanSlides.exe` and measures
how fast the first slide appears and how much memory the whole program uses,
including the Microsoft Edge WebView2 processes it starts. It runs on a
developer machine, not in CI: shared runners give numbers that change from
run to run.

```powershell
node tests/corpus/fetch-corpus.mjs
npm ci --ignore-scripts
powershell -File tests/perf/Measure-Performance.ps1 -ExePath build\Release\LeanSlides.exe -Runs 10
```

It writes `artifacts/perf-windows/perf-windows.json` (every launch) and
`perf-windows.md` (the medians). The first run writes the large deck to
`artifacts/perf-windows/large.pptx` with `make-perf-deck.py`. The walk cases
need Node 22 or newer.

## What is measured

Each launch runs `LeanSlides.exe --trace-timing --exit-after-render=MS` and
reads the host's timing lines on a reader thread, so the host never waits on
a full pipe.

- **Window visible** and **first slide drawn** are milliseconds from process
  start on the host's own clock. With no deck, the second figure is when the
  start page is ready.
- **Settled memory** is the private memory of the whole process tree
  (LeanSlides.exe and every process created under it after it started), once
  three samples 250 ms apart agree within 1.5 MiB.
- **Highest** is the most private memory the tree held during the launch.
- **Peak working sets (sum)** adds up each process's own peak working set.
  The processes peak at different moments and share pages, so this sum is an
  upper bound, not a moment that happened.

Before each launch the script waits until no WebView2 process of an earlier
launch is left. It refuses to run while another copy of the same executable
is running.

The decks:

| Case | Deck |
| --- | --- |
| small | `tests/hosts/fixtures/smoke.pptx`, 3 slides, 8 KB |
| typical | `poi/alterman_security.pptx` from the public corpus, 23 slides, 0.9 MB |
| large | made by `make-perf-deck.py`: 240 slides, each a 1280x720 PNG of about 200 KB and a speaker note, 46.1 MB |

"After every slide" drives the running app over the DevTools protocol
(`visit-slides.mjs`, which uses only the Runtime and Input domains) and
presses Page Down until the last slide is drawn, then measures settled
memory. "After five walks" does that five times, going back to the first
slide in between.

## Results

Measured on 2026-11-25 on an Intel Core i7-13620H (16 logical processors),
39.6 GiB of memory, Windows 11 Pro build 26300, WebView2 Runtime
158.0.4370.33. Medians of 10 launches (3 for five walks); no launch failed and
every launch settled.

| Case | Window visible | First slide drawn | Settled memory | Highest | Peak working sets (sum) |
| --- | ---: | ---: | ---: | ---: | ---: |
| no deck | 114 ms | 424 ms | 89.4 MiB | 90.3 MiB | 291.3 MiB |
| small | 115 ms | 450 ms | 91.9 MiB | 93.0 MiB | 300.6 MiB |
| typical | 115 ms | 455 ms | 99.0 MiB | 99.1 MiB | 318.7 MiB |
| large | 124 ms | 513 ms | 150.8 MiB | 151.2 MiB | 408.3 MiB |
| large, after every slide | 110 ms | 487 ms | 294.4 MiB | 294.6 MiB | 999.4 MiB |
| large, after five walks | 142 ms | 592 ms | 522.9 MiB | 522.9 MiB | 1,228.5 MiB |

One walk through the 240 slides took 4.8 s (median of 10), about 20 ms a
slide.

The two walk rows and the walk time were measured with the
`visit-slides.mjs` of 0.1.1, which attached to the page with Playwright.
Most of the memory those rows add came from that walker and from when the
sample is taken, not from LeanSlides (see the next section). They are to be
measured again.

## Memory while paging

Paging again and again through the large deck seemed to make memory grow
without end: 151 MiB after opening, 294 MiB after one walk, 523 MiB after
five. `measure-walks.mjs` (below) shows the same pattern in headless
Chromium on Linux and where it comes from. Two things add up:

- The 0.1.1 walker attached with Playwright, which turns on the DevTools
  Network domain for every page it attaches to. While a client has that
  domain on, Chromium keeps a copy of each response whose resource is
  collected, and every visit loads the slide's picture again (the host sends
  `Cache-Control: no-store`). After the walker leaves, the copies are
  garbage, but they stay until the next garbage collection. In the renderer's
  buffer partition they were 58 MiB after one walk and 241 MiB after five,
  where they stopped growing.
- Settled memory is sampled as soon as three samples agree, at least 3 s
  after the walk. Chromium collects the garbage of the walk a few seconds
  after the page goes quiet, often after that. Before it does, the Blink
  heap holds the elements and styles of every slide and thumbnail drawn
  since the last collection.

With the walker that uses only the Runtime and Input domains, settled
memory after five walks was 19 percent above one walk on Linux, most of it
Blink heap that had not been collected yet. Thirty seconds after the walk,
memory was between 90 and 98 MiB after one, two, five and ten walks, with
either walker. The figures are in the next section.

The decoded pictures are not part of the growth. Chromium keeps them in
discardable shared memory, about 450 MiB for the large deck on Linux, which
is reached during the first walk and does not grow after it. Every drawn
thumbnail decodes its slide's picture at full size.

## Headless Chromium on Linux

`measure-walks.mjs` measures the reader the same way in headless Chromium
on Linux, to compare two versions on one machine. It does not replace the
Windows figures: it measures the reader in a browser, not LeanSlides.exe
with WebView2. For each case it starts Chromium with the host's browser
arguments, serves `assets/` and the deck as the host does (`headless.mjs`),
and sends the deck; the walk cases run the walker once with N walks. It
records the first slide time, settled private memory (RssAnon and swap of
the browser and every process under it, settled as on Windows), resident
shared memory, the renderer's allocators from a memory-infra dump, and with
`--idle 30` the private memory 30 seconds after the walk.

```sh
node tests/corpus/fetch-corpus.mjs
npm ci --ignore-scripts
node tests/perf/measure-walks.mjs --walks 1,2,5,10 --runs 3 --idle 30
```

`--walker` and `--assets` measure another version's walker and reader with
the same script. It writes `artifacts/perf-linux/walks.json` and prints a
table of medians.

Measured on 2026-12-01 in a Linux container (Intel Xeon at 2.10 GHz, 4
logical processors, 15.7 GiB) with headless Chromium 158.0.8127.36,
medians of 3 launches per case, the 0.1.1 walker and the current one taken
in turn on the same machine. "Shared" is the decoded pictures in
discardable shared memory, which is not in the private figures.

| Case | Walker | ms a slide | Settled memory | 30 s after | Buffer partition | Blink heap | Shared |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| large, opened | | | 69.7 MiB | 75.3 MiB | 2.2 MiB | 5.4 MiB | 37.1 MiB |
| large, after 1 walk | 0.1.1 | 18.7 | 171.3 MiB | 91.5 MiB | 58.3 MiB | 46.9 MiB | 454.1 MiB |
| large, after 1 walk | current | 8.9 | 120.3 MiB | 90.2 MiB | 3.7 MiB | 44.3 MiB | 453.0 MiB |
| large, after 2 walks | 0.1.1 | 14.6 | 239.2 MiB | 93.6 MiB | 128.9 MiB | 52.9 MiB | 452.2 MiB |
| large, after 2 walks | current | 8.8 | 127.7 MiB | 93.6 MiB | 3.2 MiB | 48.6 MiB | 452.0 MiB |
| large, after 5 walks | 0.1.1 | 19.5 | 356.6 MiB | 97.7 MiB | 241.4 MiB | 66.5 MiB | 451.9 MiB |
| large, after 5 walks | current | 11.7 | 143.3 MiB | 97.4 MiB | 3.5 MiB | 58.5 MiB | 452.8 MiB |
| large, after 10 walks | 0.1.1 | 19.9 | 363.7 MiB | 93.9 MiB | 241.7 MiB | 75.9 MiB | 452.2 MiB |
| large, after 10 walks | current | 11.2 | 158.7 MiB | 95.7 MiB | 3.7 MiB | 71.6 MiB | 452.9 MiB |

The 30-second figures include about 5.6 MiB that the memory dump itself
leaves (the opened large deck settled at 69.7 MiB). The small and typical
decks settled at 63.7 and 68.0 MiB and drew their first slide in 23 and 31
ms with the current walker; the walker plays no part in those cases.

## Mistakes the harness avoids

- Reading the timing pipe only at exit: the host's `WriteFile` blocks once
  the pipe is full, and a walk of the large deck stalled at slide 34.
- Waiting for slides with Playwright's `page.waitForSelector`: the element
  handles it returns keep every drawn slide alive under the DevTools console,
  which added about 100 MiB a walk that the app itself does not use.
- Attaching with Playwright at all: it turns on the Network domain, and the
  copies of responses that keeps were most of the growth "after five walks"
  measured with 0.1.1. `visit-slides.mjs` speaks the protocol itself with
  the Runtime and Input domains only, and waits for each slide with a
  MutationObserver in the page, so it keeps no handle either.
  `tests/reader/paging-memory.test.mjs` fails if the walker leaves copies of
  pictures in the renderer.
