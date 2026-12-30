# Windows host

`LeanSlides.exe` is a Win32 window with one WebView2 control. The reader page
and everything it loads come from `https://app.leanslides.invalid/`, which the
host answers itself through `WebResourceRequested`. Nothing is mapped from
disk except the `assets` folder beside the executable, and no request goes to
the network.

## What the host serves

| Address | Answer |
| --- | --- |
| `/reader.html`, `/reader.css`, `/reader.js`, ... | files from `assets/` (letters, digits, `.`, `_`, `-`, `/` only; no `..`; at most 64 MiB) |
| `/deck/<tab>/<generation>/index.json` | the deck index (also sent inline with the `document` message) |
| `/deck/<tab>/<generation>/details.json` | every slide's title, text and notes |
| `/deck/<tab>/<generation>/slide/<n>.json` | slide `n`'s model (from 0), or `{"error": code}` if that slide cannot be read |
| `/deck/<tab>/<generation>/media?id=<id>` | a picture a built slide names, `id` percent-encoded |

A deck address is answered only for the deck the host holds, and only while
its tab is active (`IsCurrentDeckRequest` in `src/windows/DeckUrl.h`). An
address from a closed tab, a background tab, or an older generation (the file
changed on disk) gets 404. Pictures are served only as PNG, JPEG, GIF or BMP
(`IsServableMediaType`), after the core has checked that a built slide names
the part and that its bytes start with that format's signature.

The host keeps only the active tab's deck in memory. Selecting another tab
reads that file again.

## Messages

Reader to host: `ready`, `rendered`, `renderFailed`, `open`, `openRecent`,
`clearRecent`, `clearPlaces`, `openInEditor`, `link`, `setTheme`, `selectTab`,
`closeTab`, `reload`.

Host to reader: `host`, `theme`, `tabs`, `empty`, `status`, `placesCleared`,
`document` (`deckUrl`, `index`, `coreMs`, `place`, `first`), `fallback`
(`report` with the error code and a sentence).

`place` and `first` in `document` are optional. `place` is the remembered
slide, from 0 (see "Reading positions"). `first` is `{"slide": n, "model":
{...}}`, the model of the slide the deck opens on, so that the page does not
have to ask for it before it can draw. The host leaves `first` out when that
slide cannot be read or its model is over 2 MiB, and in the smoke test; the
page then fetches the slide as it fetches every other one.

A link goes to Windows only after `NormalizeExternalLink` (`src/core/Links.h`)
accepts it: `http` and `https` with a host, or `mailto` with addresses and
subject, body, cc and bcc only.

## Reading positions

A deck reopens on the slide it was last left on. The rules are in
`src/core/Places.h` and are the same in every host.

What is kept, per deck: two hashes, the slide's number, and the time. No file
name, no path, and nothing from the slides is kept in readable form.

- The content key is a hash of the file's list of parts with their sizes and
  checksums. That list is read anyway to open the deck. The same deck under
  another name or in another folder has the same key.
- The name key is a hash of the file name, the date the deck was created, and
  its author. Editing changes none of them. A deck that does not say when it
  was created has no name key, and is found by its content only.

The hashes (FNV-1a, 64 bits) keep names out of the store. They are not a
secret: someone who has a copy of a deck can work out its keys and see that
the deck was opened.

Which slide a deck opens on:

1. The place of the deck with the same content key.
2. Otherwise the newest place with the same name key. This is an edited deck.
   It opens on the same slide number. Slides added or removed before that
   slide are not followed.
3. Otherwise slide 1. A place past the last slide opens the last slide.

A tab that is already open keeps its own slide, also when its file changes on
disk and is read again. The remembered place is used only when a deck is
opened. The deck is drawn on that slide from the start; slide 1 is not drawn
first.

The place is the slide on screen, also during a show. Presenting is not
changed by it: F5 and the Present button start at the first shown slide, and
Shift+F5 at the current one. After a show the place is the slide the show
ended on.

A deck that never left its first slide is not recorded. At most 1,000 decks
are kept, and the oldest goes first.

A place is saved 400 ms after the slide changes, and at once when the window
closes or Windows signs out. If LeanSlides is ended by force, at most the
last 400 ms are lost.

- Windows: `%LOCALAPPDATA%\LeanSlides\places.txt`, one line of text per deck.
  It is written to `places.txt.new` and then renamed. `LEANSLIDES_TEST_DATA_DIR`
  puts it in another folder, for tests.
- macOS: the string `LeanSlidesPlaces` in the app's preferences, in the same
  format.

A missing, damaged or unwritable store never stops a deck from opening. Lines
that do not follow the format are dropped.

"Forget all reading positions" in the settings deletes the file, or the
preference on macOS. The slide a deck is on at that moment is not recorded
again until another slide is shown.

## Start-up

Most of a launch is the browser starting, in processes of its own, so both
hosts ask for it as early as they can and do the rest beside it.

On Windows WebView2 needs LeanSlides's window, but not on screen. The window
is made, the browser is launched, and then the window is shown
(`WaitForBrowserLaunch`: at most 100 ms later). The search for an installed
editor and the reading of the deck given on the command line run on threads
of their own meanwhile. If the file changed after it was read, or could not
be read, it is read again.

On macOS the reader page is made and loaded at launch, before AppKit has
started, and the first window takes it (`+[LSDocumentWindowController
prepareReader]`). Until then it has no document, and every deck address is
a 404. Later windows make their own page. The smoke test does not prepare
one.

The installed editor is looked for beside this too.

The first slide waits for the preset shapes. The Windows host has them asked
for with the scripts, by a `Link` header on `reader.html`; WebKit does not use
such a preload. In WebView2 the page is not laid out or drawn
(`data-starting`) until the host's first `document`, `fallback` or `empty`,
or until 400 ms after `ready` when the host is still reading.

## Smoke test contract

`LeanSlides.exe --smoke-test FILE` opens one file, waits for `rendered`, then
probes the page. The reader must keep these for the probe:

- `document.documentElement.dataset.renderState` is `ready` once the first
  slide is drawn;
- `document.documentElement.dataset.slides` is the slide count;
- the drawn slide element has the `data-rendered-slide` attribute;
- the reader fetches `slide/0.json` from the deck address (the probe finds
  the deck address from that request).

The probe then fetches `details.json`, slide 2's model and its picture, and
three addresses the host must refuse (an older generation, a slide past the
end, and a part no slide names). It passes when the slide has text, the
details count every slide and hold a note, the picture loads, the three
refusals are 404, no resource came from outside the app origin, and the
Content Security Policy reported nothing. ctest runs it on
`tests/hosts/fixtures/smoke.pptx`, and on `fallback.odp`, where it must fail.

The resource check covers what the page loaded. It is not a network
measurement; that is the next section.

## Network

`tests/hosts/Observe-Network.ps1` launches LeanSlides with no deck,
`smoke.pptx`, `network.pptm`, and a typical corpus deck, watches each for 8
seconds, and closes it. `network.pptm` (written by
`tests/hosts/fixtures/make-network-fixtures.py`) points every outside
reference a deck can hold at a listener on `127.0.0.1:47913`: a linked
picture, a linked picture fill, an external picture, a linked video, a
linked OLE object, a linked background, and hyperlinks on a slide and in the
notes. It also carries a macro project. The script watches three things:

- connections to that listener;
- every TCP connection and UDP endpoint of LeanSlides.exe and its WebView2
  processes, read from the IP helper tables every 50 ms plus the time a read
  takes (the largest gap between reads is in each result);
- every URL in Chromium's network log (`--log-net-log`).

A case fails if the listener gets a connection, if LeanSlides.exe has any
socket, if the log names a URL outside `https://app.leanslides.invalid/`, or
if the browser did not get LeanSlides's own arguments together with the log
argument.

CI runs it on every push with `-SocketsOnly`: the listener and the
connection tables, with LeanSlides setting its own browser arguments, and no
network log. On the GitHub Windows runner (WebView2 157.0.4341.46 and .60)
the browser process did not receive `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`, with
or without LeanSlides's own arguments, so the log could not be turned on
there. The cause is not known. The log check runs on a PC.

On 2026-11-25, on a Windows 11 laptop with WebView2 158.0.4370.33, every case
passed: no listener connection, no socket of LeanSlides.exe, and only reader
URLs in the log (12 to 22 per case). In every case the WebView2 browser
process also opened HTTPS connections to addresses in the range that
`substrate.office.com` (Microsoft 365) resolves to, about 2.6 to 3.4 seconds
after start. The network log does not show them; the runtime makes them on
its own. LeanMark recorded the same connections on a PC with a work account
added to Windows. On the CI runner, with LeanSlides's own arguments, the
runtime made none. Other PCs have not been measured.

## Browser arguments

`--disable-background-networking --disable-component-update --disable-sync
--no-first-run --disk-cache-size=1048576 --media-cache-size=1048576
--disable-gpu --disable-software-rasterizer
--enable-features=NetworkServiceInProcess2`. These are LeanDoc's, measured
there on Word documents. LeanSlides has not measured them on slides yet;
`LEANSLIDES_BROWSER_PROFILE=gpu` or `plain` runs without them for that
comparison.

## macOS host

`LeanSlides.app` (`macos/`) is an AppKit NSDocument app with the system
WKWebView. Each deck opens read-only in its own window, and windows group as
macOS window tabs, so the reader's own tab strip stays hidden (`tabs: false`
in the `host` message).

The reader page and everything it loads come from `leanslides://app/`,
answered by `LSSchemeHandler`: the same `assets/` files as on Windows, from
`Contents/Resources/assets`, and the same deck addresses, below
`leanslides://app/deck/<tab>/<generation>/`, parsed by `core/DeckUrl.h`. A
deck address is answered only for the window's own deck and its current
generation. There is no local server and no `file://` access.

The reader posts through the `leanslides` script message handler and hears
the host through a `leanslides-message` event; the messages are the ones
above, plus `present`/`presenting`, which put the window in and out of macOS
full screen. Only `reader.html` may load in the main frame; new windows,
dialogs, media capture, link previews, and WebKit's fetching menu items are
refused, and the data store is non-persistent.

`--smoke-test`, `--trace-timing`, and `--exit-after-render` work as on
Windows. WebKit leaves custom-scheme loads out of the page's resource timing,
so the macOS probe asks the host which addresses it answered.
`tests/hosts/Test-MacHost.sh` runs the smoke test on `smoke.pptx` and
`fallback.odp`, in Japanese, Simplified Chinese, and Russian, with real key events
(Command+Return, Esc, Command+Shift+C), and with a second deck as a tab.

`tests/hosts/observe-network-macos.py` is the macOS network check: the same
listener on `127.0.0.1:47913` that `network.pptm` points at, and `lsof` over
the LeanSlides process and the WebKit processes it starts, with no deck,
`smoke.pptx`, `network.pptm`, and the sample deck. A case fails on any
listener connection or any internet socket. It has no equivalent of
Chromium's network log.
