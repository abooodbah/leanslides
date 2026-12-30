# Changelog

All notable changes to LeanSlides are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.4.0] - 2026-12-30

### Added

- A presentation reopens on the slide it was left on, on Windows and macOS,
  also after LeanSlides was closed or ended. It is found again after it was
  moved or renamed, and in most cases after it was edited. Each tab that is
  open keeps its own slide as before, and F5 still starts a show at the first
  slide. What is kept is two hashes, a slide number and a time for each of the
  last 1,000 presentations, on this computer only: no file names and nothing
  from the slides. **Forget all reading positions** in the settings deletes
  them. The rules are in [docs/HOST.md](docs/HOST.md#reading-positions).

### Changed

- On Windows a file opens straight on its slide. The start page no longer
  shows for a moment before it. The browser that draws the slides starts at
  the same time as the rest of LeanSlides, and the page no longer has to ask
  for the first slide.
- The uninstaller also removes the reading positions.

## [0.3.1] - 2026-12-28

### Fixed

- Switching between tabs no longer goes back to the first slide. Each tab
  keeps its own slide, zoom and scroll position; a newly opened one starts on
  the first slide, fitted to the window.

## [0.3.0] - 2026-12-21

### Added

- A Russian interface. Choose Русский under Language in the settings, or
  leave Language on Same as Windows (or Same as macOS) and a Russian system
  language picks it. Ukrainian, Belarusian, and other Cyrillic languages stay
  English. The macOS menus are in Russian too. The Russian slide count takes
  the three number forms (1 слайд, 2 слайда, 5 слайдов). The Windows file
  dialog title and the start-up error messages stay English in every
  language.
- A macOS preview: `LeanSlides.app`, one universal app for Apple silicon
  and Intel Macs on macOS 12 or later, showing the same reader in the
  system's WKWebView. It is built, tested and packaged by CI as
  `LeanSlides-vX.Y.Z-macos-universal-preview.zip` with a `.sha256` and a
  `.metadata.json` file, and this is the first release to attach it. It is
  ad-hoc signed and not notarized, so macOS asks once before the first
  launch.

### Changed

- The Windows and macOS hosts share one copy of the deck-link parsing.

## [0.2.0] - 2026-12-01

### Changed

- The memory measurement for paging through a large deck again and again
  works as a person paging would and samples later.
  `tests/perf/visit-slides.mjs` speaks the DevTools protocol itself with the
  Target, Runtime and Input domains only, waits until each slide is painted
  (its pictures decoded and a frame produced) before the next key, works when
  started through a link, and `Measure-Performance.ps1` fails when it did
  not walk. Memory is reported at its peak during the walk and 30 seconds
  after it; the target, five walks within 10 percent of one walk, applies to
  the figure 30 seconds after. The earlier walker attached through
  Playwright, which turns on the DevTools Network domain, and in headless
  Chromium on Linux the copies of pictures that keeps were most of the
  growth after one and five walks. On Windows the new walker gave 193.8 MiB
  after one walk, 201.9 after five and 213.0 after ten (one launch each);
  the earlier one gave 294.4 after one and 523 after five.
  `tests/perf/measure-walks.mjs` measures the same way in headless Chromium
  on Linux.

### Fixed

- Vertical text in table cells (`vert`, `vert270` and the other vertical
  directions) is drawn down the cell, and the row keeps its height. It was
  drawn across, which made rows grow: the table on the first slide of
  `poi/table_test2.pptx` was 395.7 points tall, and is now 258.2 points
  against PowerPoint's 253.13.
- Table text takes the table style's colour: the header row of a "Medium
  Style 2" table is white, not black. A part of a table style that
  sets only bold no longer drops the colour the whole table sets.
- Text whose first paragraph has space before it was drawn lower than in
  PowerPoint by that space, up to 24 points in the public test decks.
  PowerPoint puts no space above the first paragraph of a text box;
  LeanSlides now leaves it out there and in table cells.

## [0.1.1] - 2026-11-25

### Fixed

- A window could stay blank, or show "LeanSlides could not start", when
  another LeanSlides had left the shared WebView2 browser stopped or had
  started it with other settings. A start that fails, or has not shown the
  reader after 20 seconds, is now tried once more with a second WebView2
  folder inside the first one.

## [0.1.0] - 2026-11-25

### Added

- First release. Opens `.pptx`, `.ppsx`, `.potx`, `.pptm`, `.ppsm`, and
  `.potm` presentations for reading and presenting on Windows 10 and 11 x64.
  Macros, OLE objects, and ActiveX controls never run, and nothing a file
  links to is fetched.
- Slide thumbnails, keyboard navigation, fit and zoom, F5 presentation,
  speaker notes, find across slides, and copying slide text.
- Tabs, five themes, a settings page with the keyboard shortcuts, and an
  interface in English, Simplified Chinese, and Japanese.
- A per-user installer and uninstaller in the release ZIP.
