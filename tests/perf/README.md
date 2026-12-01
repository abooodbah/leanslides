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
`artifacts/perf-windows/large.pptx` with `make-perf-deck.py`. `package.json`
asks for Node 20 or newer; the walk cases need Node 22 or newer, for the
WebSocket that `visit-slides.mjs` uses, and `visit-slides.mjs` and
`measure-walks.mjs` stop with a message on an older Node. Keep the
LeanSlides window visible while a walk runs (not minimised, the screen not
locked): the walker waits for each slide's frame with
`requestAnimationFrame`, which does not run in a hidden window.

## What is measured

Each launch runs `LeanSlides.exe --trace-timing --exit-after-render=MS` and
reads the host's timing lines on a reader thread, so the host never waits on
a full pipe.

- **Window visible** and **first slide drawn** are milliseconds from process
  start on the host's own clock. With no deck, the second figure is when the
  start page is ready.
- **Memory 30 s after** is the private memory of the whole process tree
  (LeanSlides.exe and every process created under it after it started) 30
  seconds (`-AfterSeconds`) after the first slide is drawn, or after the walk
  ends. Chromium collects the garbage of a walk a few seconds after the page
  goes quiet, so this is the figure that says whether memory grows with the
  walks. The memory target applies to it: five walks within 10 percent of
  one walk.
- **Peak during walk** is the most private memory the tree held while the
  walker walked, sampled every 500 ms.
- **Page time a slide** is the walker's time from Page Down to the slide on
  the screen: its pictures decoded and a frame produced with them.
- **Settled memory** is the earlier method, kept to compare with the
  Results below: the private memory of the tree once three samples 500 ms
  apart agree within 1.5 MiB (at least 3 s after the first slide or the
  walk). It is often taken before Chromium's collection.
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
(`visit-slides.mjs`, which uses only the Target, Runtime and Input domains)
and presses Page Down, waiting each time until the slide is painted, until
the last slide is on the screen. "After five walks" and "after ten walks" do
that five and ten times, going back to the first slide in between. The
script stops if the walker does not report the deck's slides and the walks
asked for.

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

These figures were taken with the earlier method: the settled sample, and an
earlier `visit-slides.mjs` that attached to the page through Playwright and
moved on as soon as each slide was in the page, without waiting for it to
be painted. With that walker one walk through the 240 slides took 4.8 s
(median of 10), about 20 ms a slide. The next section gives the likely cause
of what they add.

The walk rows were measured again with the method above on 2026-12-01 on the
same laptop (WebView2 158.0.4370.45), one launch each, with other programs
running:

| Case | Page time a slide | Peak during walk | Memory 30 s after | Settled memory |
| --- | ---: | ---: | ---: | ---: |
| large, after every slide | 33.5 ms | 213.7 MiB | 193.8 MiB | 219.0 MiB |
| large, after five walks | 298.8 ms | 234.8 MiB | 201.9 MiB | 202.9 MiB |
| large, after ten walks | 35.5 ms | 251.3 MiB | 213.0 MiB | 212.3 MiB |

30 seconds after, five walks are 4.2 percent above one walk and ten are 9.9
percent above. The page time of the five-walk launch is not explained; the
other two launches do not show it.

## Memory while paging

On Windows, paging again and again through the large deck seemed to make
memory grow without end: 151 MiB after opening, 294 MiB after one walk, 523
MiB after five. In headless Chromium on Linux, `measure-walks.mjs` (below)
shows the same pattern with the earlier walker, and where it comes from:

- The earlier walker attached with Playwright, which turns on the DevTools
  Network domain for every page it attaches to. While a client has that
  domain on, Chromium keeps a copy of each response whose resource is
  collected, and every visit loads the slide's picture again (the host sends
  `Cache-Control: no-store`). After the walker leaves, the copies are
  garbage, but they stay until the next garbage collection. They sit in the
  renderer's buffer partition, up to about 240 MiB after five walks.
- The settled sample is taken as soon as three samples agree, at least 3 s
  after the walk. Chromium collects the garbage of a walk a few seconds
  after the page goes quiet, often after that.
- The earlier walker did not wait for slides to be painted: in
  `tests/reader/paging-memory.test.mjs` it left 102 of 119 slides before
  their picture was on the screen. It walked faster than a person pages and
  made garbage faster.

With the walker that waits for each slide to be painted and turns on no
Network domain, memory 30 seconds after the walk was 87.0, 88.1, 86.8 and
87.1 MiB after one, two, five and ten walks (medians of 3 on Linux, below):
five walks 0.2 percent below one walk, ten 0.1 percent above. With the
earlier walker it was 87.1, 89.6, 93.7 and 93.9 MiB, because its copies
grow the renderer during the walk.

These are figures for the reader in a browser, served over HTTP. On Windows
the page is served through WebView2's `WebResourceRequested`, so the
earlier walker is the likely cause of the Windows rows, not a measured one:
the new walker's rows above are far lower, but the two walkers were not run
side by side on the same day.

The decoded pictures are not part of the growth. Chromium keeps them in
discardable shared memory, about 450 MiB for the large deck on Linux, which
is reached during the first walk and does not grow after it. Every drawn
thumbnail decodes its slide's picture at full size.

## Headless Chromium on Linux

`measure-walks.mjs` measures the reader the same way in headless Chromium
on Linux, to compare two versions on one machine. It does not replace the
Windows figures: it measures the reader in a browser, not LeanSlides.exe
with WebView2. For each case it starts Chromium with the host's browser
arguments, serves `assets/` and the deck as the host does (`headless.mjs`)
and sends the deck. Its own DevTools connection finds the page's renderer
(the one process that holds a 48 MiB buffer the page makes for one memory
dump) and detaches before the walk, so only the walker is attached. The walk
cases run the walker once with N walks. It records the first slide time;
private memory (RssAnon and swap of the browser and every process under it)
at its peak during the walk, 30 seconds after the walk (`--after`), and
settled as in the earlier method; resident shared memory; and the page
renderer's private memory and allocators 30 seconds after.

```sh
node tests/corpus/fetch-corpus.mjs
npm ci --ignore-scripts
node tests/perf/measure-walks.mjs --walks 1,2,5,10 --runs 3
```

`--walker` and `--assets` measure another version's walker and reader with
the same script. It writes `artifacts/perf-linux/walks.json` and prints a
table of medians.

Measured on 2026-12-01 in a Linux container (Intel Xeon at 2.10 GHz, 4
logical processors, 15.7 GiB) with headless Chromium 158.0.8127.36: medians
of 3 launches per case, the earlier walker (with the earlier `assets/`, the
same reader) and the current one taken in turn on the same machine. Both
include the memory the script's two memory dumps leave in the browser
process, about 5 MiB.

| Case | Walker | Page time a slide | Peak during walk | 30 s after | Settled (earlier method) |
| --- | --- | ---: | ---: | ---: | ---: |
| small, opened | earlier / current | | | 69.0 / 69.1 MiB | 69.2 / 69.3 MiB |
| typical, opened | earlier / current | | | 72.7 / 73.1 MiB | 73.0 / 73.7 MiB |
| large, opened | earlier / current | | | 73.7 / 73.6 MiB | 74.5 / 75.0 MiB |
| large, after 1 walk | earlier | (16.7 ms, not painted) | 165.9 MiB | 87.1 MiB | 164.9 MiB |
| large, after 1 walk | current | 33.8 ms | 119.8 MiB | 87.0 MiB | 109.6 MiB |
| large, after 2 walks | earlier | (15.2 ms, not painted) | 235.8 MiB | 89.6 MiB | 233.6 MiB |
| large, after 2 walks | current | 33.5 ms | 123.9 MiB | 88.1 MiB | 114.4 MiB |
| large, after 5 walks | earlier | (14.0 ms, not painted) | 362.7 MiB | 93.7 MiB | 346.6 MiB |
| large, after 5 walks | current | 33.6 ms | 133.1 MiB | 86.8 MiB | 121.9 MiB |
| large, after 10 walks | earlier | (16.5 ms, not painted) | 392.1 MiB | 93.9 MiB | 366.0 MiB |
| large, after 10 walks | current | 33.8 ms | 140.4 MiB | 87.1 MiB | 125.3 MiB |

The earlier walker's time a slide is its own pace, not page time: it did
not wait for the slide to be painted. The small, typical and opened large
decks drew their first slide in 20, 24 and 25 ms with the earlier side and
19, 21 and 30 ms with the current one; the walker plays no part in those
cases.

## Mistakes the harness avoids

- Reading the timing pipe only at exit: the host's `WriteFile` blocks once
  the pipe is full, and a walk of the large deck stalled at slide 34.
- Waiting for slides with Playwright's `page.waitForSelector`: the element
  handles it returns keep every drawn slide alive under the DevTools console,
  which added about 100 MiB a walk that the app itself does not use.
- Attaching with Playwright at all: it turns on the Network domain, and in
  headless Chromium on Linux the copies of responses that keeps were most of
  the growth after one and five walks. `visit-slides.mjs` speaks the
  protocol itself with the Target, Runtime and Input domains only, and keeps
  no handle.
- Moving on when the slide is in the page: most slides were then never
  painted. The walker waits for the slide's pictures to decode and for a
  frame with them before the next key.
- Sampling before Chromium collects the garbage of the walk: the memory
  target uses the figure 30 seconds after the walk.
- Checking whether the walker is the main module by comparing
  `import.meta.url` with `process.argv[1]`: started through a symbolic link
  it then did nothing and exited 0. `visit-slides.mjs` is a script only, and
  `Measure-Performance.ps1` stops if it does not report the deck's slides and
  the walks asked for.
- Taking the first renderer's memory dump: a full Chrome has several
  renderers. The scripts find the page's own.

`tests/reader/paging-memory.test.mjs` checks the walker (a symbolic link,
paint before the next key, no copies of pictures left) and the reader
(after a collection, the same DOM after one walk and four, and no more
picture resources than the stage and the thumbnails it keeps drawn).
