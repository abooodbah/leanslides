# Changelog

All notable changes to LeanSlides are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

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
  growth after one and five walks. It is the likely cause of the Windows
  figures as well, which are to be measured again.
  `tests/perf/measure-walks.mjs` measures the same way in headless Chromium
  on Linux.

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
