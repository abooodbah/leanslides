# LeanSlides: a free, read-only PowerPoint (.pptx) viewer for Windows, with a macOS preview

Open a .pptx without an office suite. LeanSlides shows the slides, presents
them full screen, never runs macros, and never fetches anything the file
points to. It is for Windows 10 and 11, with a macOS preview. MIT licensed, no
telemetry. The 0.4.0 Windows download is a ZIP of about 0.9 MB.

[Website](https://abooodbah.github.io/leanslides/) · [Microsoft Store](https://apps.microsoft.com/detail/9N38K66CBJZ3) · [For IT](https://abooodbah.github.io/leanslides/for-it/) · [Releases](https://github.com/abooodbah/leanslides/releases) · [Releases feed (Atom)](https://github.com/abooodbah/leanslides/releases.atom) · [All Lean apps](https://abooodbah.github.io/)

[![Latest release](https://img.shields.io/github/v/release/abooodbah/leanslides)](https://github.com/abooodbah/leanslides/releases/latest) [![Microsoft Store](https://img.shields.io/badge/Microsoft%20Store-9N38K66CBJZ3-0078d4)](https://apps.microsoft.com/detail/9N38K66CBJZ3) [![Chocolatey version](https://img.shields.io/chocolatey/v/leanslides)](https://community.chocolatey.org/packages/leanslides) [![MIT license](https://img.shields.io/github/license/abooodbah/leanslides)](LICENSE) [![GitHub downloads](https://img.shields.io/github/downloads/abooodbah/leanslides/total)](https://github.com/abooodbah/leanslides/releases) [![Build and test](https://github.com/abooodbah/leanslides/actions/workflows/build.yml/badge.svg?branch=main)](https://github.com/abooodbah/leanslides/actions/workflows/build.yml)

<a href="https://apps.microsoft.com/detail/9N38K66CBJZ3"><img src="site/assets/microsoft-store-badge.svg" width="201" height="55" alt="Download LeanSlides from the Microsoft Store"></a> <a href="https://alternativeto.net/software/leanslides/about/?utm_source=badge&utm_medium=referral"><img src="site/assets/alternativeto-badge.svg" width="171" height="55" alt="LeanSlides is listed on AlternativeTo, the app directory"></a>

![LeanSlides on Windows showing slide 2 of a five-slide garden plan, with the slide thumbnails beside it](site/assets/leanslides-window.png)

*LeanSlides 0.2.0 on Windows with a sample deck. The deck and the capture
script are in [docs/images/screenshot-source/](docs/images/screenshot-source/).*

<a href="https://www.youtube.com/watch?v=zs4d9JtEo6A"><img src="site/assets/leanslides-video.jpg" width="480" alt="Watch the one-minute video: open a PowerPoint file without PowerPoint"></a>

[Watch the one-minute video: open a PowerPoint file without PowerPoint](https://www.youtube.com/watch?v=zs4d9JtEo6A)

LeanSlides opens `.pptx`, `.ppsx`, and `.potx` files, and the macro-enabled
`.pptm`, `.ppsm`, and `.potm` without running their macros. It is the fourth
of the Lean apps, small read-only viewers with the same look:
[LeanMark](https://github.com/abooodbah/leanmark) for Markdown,
[LeanDoc](https://github.com/abooodbah/leandoc) for Word documents, and
[LeanRows](https://github.com/abooodbah/leanrows) for large CSV files.

## Install

Get LeanSlides from the
[Microsoft Store](https://apps.microsoft.com/detail/9N38K66CBJZ3), where
Microsoft signs the package, or download
`LeanSlides-v0.4.0-windows-x64.zip` from the
[latest release](https://github.com/abooodbah/leanslides/releases/latest).
It runs on Windows 10 and 11, x64. LeanSlides uses the Microsoft Edge WebView2
Runtime that Windows already has; it does not bundle a browser.

- Portable: extract the ZIP and run `LeanSlides.exe`.
- Installed for your user, with no administrator rights, from the extracted
  folder:

  ```powershell
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\installer\install.ps1 -OpenDefaultAppsSettings
  ```

  It copies LeanSlides to `%LOCALAPPDATA%\Programs\LeanSlides`, adds a Start
  menu entry, and offers LeanSlides in Open With and Default Apps for the six
  extensions. It never changes a default you chose; the
  [installer notes](installer/README.md) explain the details.

The programs in the ZIP are not signed, so Windows may show an
unknown-publisher or SmartScreen warning. Compare the ZIP with the `.sha256`
file from the same release, and check where it was built:

```powershell
gh attestation verify LeanSlides-v0.4.0-windows-x64.zip --repo abooodbah/leanslides
```

## macOS (preview)

The macOS build is a preview: one universal app for Apple silicon and Intel
Macs, for macOS 12 Monterey or later. It shows the same reader as the Windows
build in the system's WKWebView, and bundles no browser.

The preview ZIP is attached to the latest release:
`LeanSlides-v0.4.0-macos-universal-preview.zip` with its `.sha256` and
`.metadata.json` files; the ZIP is about 0.8 MB. You can also build it from
source (see [Source builds](#source-builds)).

With Homebrew:

```sh
brew install --cask abooodbah/tap/leanslides
```

Unzip it and move `LeanSlides.app` to `/Applications`. Finder then offers
LeanSlides in Open With for the six extensions; it never makes itself the
default app.

### First launch

The preview is ad-hoc signed and not notarized by Apple, so Gatekeeper blocks
the first launch and says it cannot verify the app. To allow this one app:

1. Open LeanSlides once and close the message (Done or Cancel).
2. Open System Settings > Privacy & Security. Under Security, find the
   message about LeanSlides and click Open Anyway.
3. Confirm with your password. Later launches open normally.

On macOS 12, the same button is in System Preferences > Security & Privacy >
General. Do not turn off Gatekeeper for the whole system. Environments that
only allow notarized apps cannot run the preview. The `.metadata.json` file
records the signing and notarization status. The released ZIP has a
build provenance attestation like the Windows ZIP:

```sh
gh attestation verify LeanSlides-v0.4.0-macos-universal-preview.zip --repo abooodbah/leanslides
```

### What works on macOS

- Opening from Finder, Open With, the Dock, and File > Open, for `.pptx`,
  `.ppsx`, `.potx`, and the macro-enabled `.pptm`, `.ppsm`, and `.potm`
  without running their macros.
- Thumbnails, next and previous, fit and zoom, speaker notes, find in slides
  and notes, copying the slide's text, the five themes and System, the
  settings page, and English, Simplified Chinese, Japanese, and Russian, all with
  Command where Windows uses Ctrl.
- Presenting full screen with Command+Return or F5; Esc ends the show.
- Several presentations as macOS window tabs (Control+Tab, Cmd+W).
- Open in the editor hands the file to PowerPoint, or to Keynote when
  PowerPoint is not installed. With neither, the button says so.
- No network: the reader comes from the app itself through a custom URL
  scheme, WebKit may load only that scheme, and nothing a deck points to is
  fetched. There is no telemetry, update check, or account.

### What does not work yet

- It is not notarized, so Gatekeeper asks once, as above.
- Open in the editor knows PowerPoint and Keynote only; it does not offer
  LibreOffice Impress, another default app, or PowerPoint for the web.
- Full-screen presenting uses a macOS full-screen Space, with the system's
  animation; there is no presenter view.
- Trackpad gestures, VoiceOver, and the editor hand-off with PowerPoint or
  Keynote installed have not been tried on a Mac yet; CI has neither app.
- Each tab keeps its own deck in memory, where the Windows build keeps only
  the active tab's.

### Start-up and memory on macOS

These are CI numbers, not numbers from a Mac in use: the GitHub
`macos-15-intel` runner (Intel Core i7-8700B, macOS 15.7.9), medians of 5
launches, in
[run 47151120986](https://github.com/abooodbah/leanslides/actions/runs/47151120986).
Memory is the physical footprint of LeanSlides and its three WebKit
processes 5 seconds after the first slide is drawn.

| Deck | Window visible | First slide drawn | Memory |
| --- | --- | --- | --- |
| No deck (start page ready) | 327 ms | 623 ms | 48.6 MB |
| `smoke.pptx` | 311 ms | 783 ms | 54.6 MB |
| `community-garden-plan.pptx` | 280 ms | 697 ms | 58 MB |
| `large.pptx`, 240 slides | 373 ms | 835 ms | 141.6 MB |

`tests/perf/measure-macos.py` takes these on every CI run.

## What it does

- Slide thumbnails beside the slide, drawn only as they scroll into view.
- Next and previous slide with Right, Down, Page Down, or Space and Left,
  Up, or Page Up; Home and End for the first and last slide.
- Fit the slide to the window, or zoom in and out.
- A presentation reopens on the slide you left it on. The settings can forget
  all of them.
- F5 presents from the first slide, Shift+F5 from the current one, and Esc
  ends the slide show.
- Speaker notes under the slide (Ctrl+Shift+N).
- Find in every slide and its notes (Ctrl+F), with F3 and Shift+F3 for the
  next and previous match.
- Copy the slide's text (Ctrl+Shift+C), or select text and copy it.
- Several presentations in tabs, five themes, and a settings page with every
  keyboard shortcut. The interface is in English, Simplified Chinese,
  Japanese, and Russian.
- Open in the editor (Ctrl+Shift+E) hands the file to PowerPoint,
  LibreOffice Impress, or the default app for `.pptx`.

## What it draws

Slides are built from the file's own description: placeholders inherit from
their layout and master; theme colours and fonts; bullets and numbering; autofit; preset and custom shapes; solid, gradient,
picture, and pattern fills; lines with dashes and arrowheads; cropped
pictures; tables with table styles; groups; and slide, layout, and master
backgrounds.

What it does not draw is shown, not hidden. Charts, SmartArt, ActiveX
controls, video, audio, 3D models, ink, and embedded objects show the picture
the file stores for them, or a labelled box when there is none. Linked
pictures and other content outside the file are never fetched and show a
labelled box instead.

## How close it is to PowerPoint

Measured on 2026-12-01 against PowerPoint 16.0's own export of every slide,
over 550 slides from 145 public decks. The method and all numbers are in
[tests/parity/README.md](tests/parity/README.md).

- Of PowerPoint's 3,130 text lines, LeanSlides wrote 2,992 (95.6%) the same
  way on one line.
- The median structural similarity (SSIM) of a slide is 0.93, against 0.74
  for an empty slide with the right background.
- The median gain, how far the drawing moves that score from the empty slide
  towards identical, is 0.61; the quartiles are 0.35 and 0.87. 25 of 531
  slides score below their empty slide.

## Start-up time and memory

Measured on 2026-11-25 on an Intel Core i7-13620H laptop with Windows 11 and
WebView2 158, medians of 10 launches. Memory is the private memory of
LeanSlides.exe and every WebView2 process it started, once it has settled.
The method is in [tests/perf/README.md](tests/perf/README.md).

| Deck | Window visible | First slide drawn | Memory |
| --- | ---: | ---: | ---: |
| none (start page ready) | 114 ms | 424 ms | 89.4 MiB |
| 3 slides, 8 KB | 115 ms | 450 ms | 91.9 MiB |
| 23 slides, 0.9 MB | 115 ms | 455 ms | 99.0 MiB |
| 240 slides with a picture each, 46 MB | 124 ms | 513 ms | 150.8 MiB |
| the same, after paging through every slide | | | 193.8 MiB |

The last row is one launch on 2026-12-01, 30 seconds after the last slide.
After five walks through the same deck it was 201.9 MiB and after ten
213.0 MiB, one launch each. An earlier walker attached to the page through
Playwright and was sampled sooner; it gave 294.4 MiB after one walk and
523 MiB after five. [tests/perf/README.md](tests/perf/README.md) describes
both.

## Known gaps

- Charts, SmartArt, ActiveX controls, video, audio, 3D models, and ink are
  not drawn (see above).
- Double and triple (compound) lines are drawn as one line.
- A font the deck asks for that is not installed is replaced by a similar
  one, so line breaks can differ.
- Animations and transitions are not played; everything on a slide shows at
  once, including items an animation would remove.
- Windows x64, and a macOS preview that is not notarized (see
  [macOS (preview)](#macos-preview)). The Windows ZIP is not code-signed.

## Keyboard

On macOS, use Command where the table says Ctrl. Command+Return also starts
the slide show, and the macOS window tabs use Control+Tab, Control+Shift+Tab,
and Cmd+W.

| Action | Keys |
| --- | --- |
| Open a presentation | Ctrl+O |
| Next slide | Right, Down, Page Down, Space |
| Previous slide | Left, Up, Page Up |
| First / last slide | Home / End |
| Present from the first / current slide | F5 / Shift+F5 |
| End the slide show | Esc |
| Find in slides and notes | Ctrl+F |
| Next / previous match | F3 / Shift+F3 |
| Show or hide speaker notes | Ctrl+Shift+N |
| Zoom in / out / fit | Ctrl++ / Ctrl+- / Ctrl+0 |
| Copy the slide's text | Ctrl+Shift+C |
| Change theme | Ctrl+Shift+T |
| Open in the editor | Ctrl+Shift+E |
| Read the file again | Ctrl+R |
| Settings and shortcuts | Ctrl+/ or F1 |
| Next / previous tab | Ctrl+Tab / Ctrl+Shift+Tab, or Ctrl+Page Down / Ctrl+Page Up |
| Go to tab 1 to 8 / last tab | Ctrl+1 to Ctrl+8 / Ctrl+9 |
| Close tab | Ctrl+W |

## Untrusted presentations

Every file is treated as untrusted. The core reads one file within fixed
limits and refuses any part with a DTD. Macros, OLE objects, and ActiveX
controls never run. The reader page and everything it loads come from
LeanSlides's own app origin, and its Content Security Policy allows nothing
else. The host cancels navigation away from that origin, new windows, and
downloads, and denies permission requests. A link opens in your browser or
mail app only for `http`, `https`, and `mailto`, and only after a click.
[SECURITY.md](SECURITY.md) has the details and how to report a problem.

## Privacy

LeanSlides's own code makes no network requests. It has no telemetry, no
update check, and no account. Outside the presentations you open, it writes
only its settings (theme, language, and up to 10 recent files) in
`HKCU\Software\LeanSlides`, the last slide you saw in each presentation in
`%LOCALAPPDATA%\LeanSlides\places.txt`, and a WebView2 profile folder in
`%LOCALAPPDATA%\LeanSlides\WebView2`.
On macOS the same settings and slides are in the app's preferences
(`io.github.abooodbah.LeanSlides`), and WebKit is given a data store that is
never written to disk.

`places.txt` holds two hashes, a slide number and a time for each of the last
1,000 presentations. It holds no file names and nothing from the slides. The
hashes are not a secret: someone who has a copy of a presentation can check
whether it was opened. **Forget all reading positions** in the settings
deletes the file. [docs/HOST.md](docs/HOST.md#reading-positions) has the
rules.

This was measured on 2026-11-25 on one Windows 11 PC with
`tests/hosts/Observe-Network.ps1`; CI runs it on every push without the
network log. With no deck, a small deck, a typical deck, and a test deck
whose every outside reference points at a local listener, the listener got no
connection, LeanSlides.exe opened no socket, and Chromium's network log named
only LeanSlides's own reader addresses. In every case the WebView2 runtime
itself also opened HTTPS connections to Microsoft 365 addresses, which the
network log does not show; LeanMark recorded the same on a PC with a work
account added to Windows. [docs/HOST.md](docs/HOST.md#network) has the
numbers.

## Source builds

Requirements on Windows: Visual Studio 2022 or newer with the C++ workload,
CMake, and Ninja.

```powershell
scripts\dev-build.cmd Release
ctest --test-dir build\Release --output-on-failure
```

`scripts\build.ps1` builds, runs the tests, and stages the release payload in
`dist\`; `scripts\package-release.ps1 -Version 0.4.0` makes the ZIP and its
`.sha256` file from it.

The core in `src/core` is portable C++17 and also builds on Linux:

```sh
cmake -S . -B build/linux -G Ninja -DBUILD_TESTING=ON
cmake --build build/linux && ctest --test-dir build/linux
```

On macOS 12 or later, with Xcode or its command-line tools, the core, the app,
and the preview package build as one universal Release build:

```sh
cmake -S . -B build/macos -G Xcode -DCMAKE_OSX_ARCHITECTURES="arm64;x86_64" -DBUILD_TESTING=ON
cmake --build build/macos --config Release
ctest --test-dir build/macos -C Release --output-on-failure
cmake --build build/macos --config Release --target package_macos
```

Developer ID signing and notarization need credentials and a protected
release process; CI does neither.

`tools/inspect` builds `leanslides-inspect`, which prints what LeanSlides
reads from a presentation as JSON. [docs/MODEL.md](docs/MODEL.md) describes
the slide model and [docs/HOST.md](docs/HOST.md) the Windows host.

## Privacy policy

This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.

LeanSlides's own code makes no network requests. It has no telemetry, no
update check, and no account, and it never fetches anything a presentation
points to: linked pictures, videos, and objects show a labelled box instead.
A link you click opens in your browser or mail app, and **Open in the
editor** may open PowerPoint for the web in your browser; those requests are
made by those apps after your click.

The page is drawn by the Microsoft Edge WebView2 Runtime, a Microsoft
component that is installed and updated separately. That runtime may
contact Microsoft on its own, under Microsoft's terms.
[Privacy](#privacy) says what has been observed so far.

## Uninstall

- Installed with `installer\install.ps1`: Settings > Apps > Installed apps >
  LeanSlides, or the installed `uninstall.ps1`, as the
  [installer notes](installer/README.md) describe. It also removes the
  settings key, the reading positions and the WebView2 folder.
- Portable ZIP: delete the extracted folder. The settings key
  `HKCU\Software\LeanSlides` and the folder `%LOCALAPPDATA%\LeanSlides` stay
  until you delete them.

## License

[MIT](LICENSE). Bundled components keep their own licences, listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
