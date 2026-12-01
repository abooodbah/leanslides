# Changelog

All notable changes to LeanSlides are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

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
