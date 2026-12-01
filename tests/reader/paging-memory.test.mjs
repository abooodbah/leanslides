// Paging again and again through a deck of pictures with the walker of the
// Windows memory measurement (tests/perf/visit-slides.mjs). The deck is made
// here: 120 slides, each with its own 320 x 240 picture of noise (about
// 0.23 MB, so it does not compress), served the way the Windows host serves
// it (no-store). Every visit loads the slide's picture again, and the
// thumbnails far from the current slide are dropped, so the pictures of
// earlier visits become garbage. The test collects garbage while the walker
// walks, and checks:
//   - the walker works when started through a symbolic link;
//   - it waits until each slide's picture is painted before the next key;
//   - it leaves no copies of the pictures in the renderer;
//   - after a collection, the reader holds the same DOM after one walk and
//     after four, and no more picture resources than the stage and the
//     thumbnails it keeps drawn.
//
//   node --test tests/reader/paging-memory.test.mjs
//
// It needs a Chromium-based browser (see fake-host.mjs) and Node 22.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import zlib from "node:zlib";
import { findBrowser, repository } from "./fake-host.mjs";
import {
  collectGarbage, connectCdp, launchBrowser, openReader, pageRendererPid, rendererAllocators, showDeck, sleep, slideDrawn,
  startHost,
} from "../perf/headless.mjs";

const SLIDES = 120;
const MORE_WALKS = 3;
const EMU = 12700;
// The reader draws a thumbnail 400 px before it comes into view and drops
// it 2,400 px after it leaves (assets/reader.js).
const RELEASE_MARGIN = 2400;
const WALKER = path.join(repository, "tests", "perf", "visit-slides.mjs");

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(kind, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(kind, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

// An RGB PNG of pseudo-random noise, different for each seed.
function noisePng(seed, width = 320, height = 240) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  let state = (seed * 2654435761) >>> 0 || 1;
  for (let i = 0; i < raw.length; i += 1) {
    if (i % (width * 3 + 1) === 0) continue;
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    raw[i] = state & 0xff;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw, { level: 1 })), chunk("IEND", Buffer.alloc(0))]);
}

function pictureDeck() {
  const media = new Map();
  const slides = [];
  const details = [];
  for (let n = 0; n < SLIDES; n += 1) {
    const id = `ppt/media/image${n + 1}.png`;
    media.set(id, { body: noisePng(n + 1), type: "image/png" });
    const title = `Slide ${n + 1} of ${SLIDES}`;
    const model = {
      index: n, w: 12192000, h: 6858000, background: { type: "solid", color: "#ffffff" },
      shapes: [
        { kind: "shape", id: 2, name: "Title", x: 838200, y: 365125, w: 10515600, h: 1325563, geom: { preset: "rect" },
          fill: { type: "none" }, line: null,
          text: { anchor: "t", insets: [91440, 45720, 91440, 45720], wrap: true, vert: "horz", autofit: "none",
            paragraphs: [{ align: "l", marL: 0, indent: 0, bullet: null, runs: [{ t: title, size: 40, font: "Arial", color: "#000000" }], endSize: 40 }] } },
        { kind: "picture", id: 3, name: "Picture", x: 838200, y: 1825625, w: 480 * EMU, h: 360 * EMU,
          media: id, geom: { preset: "rect" }, fill: { type: "none" }, line: null },
      ],
    };
    slides.push({ text: JSON.stringify(model) });
    details.push({ index: n, hidden: false, title, text: title, notes: "" });
  }
  const pictureMiB = [...media.values()].reduce((sum, item) => sum + item.body.length, 0) / 1048576;
  return {
    index: { ok: true, kind: "pptx", slideWidth: 12192000, slideHeight: 6858000, slideCount: SLIDES, features: [] },
    detailsText: JSON.stringify({ slides: details, features: [] }),
    slides, media, pictureMiB,
  };
}

// Runs the walker; onDone is called when it prints its result, which it
// does before it leaves the page.
function runWalker(script, port, walks, onDone) {
  return new Promise((resolve, reject) => {
    const walker = spawn(process.execPath, [script, String(port), String(walks)], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    walker.stdout.on("data", (data) => {
      output += data;
      onDone();
    });
    walker.stderr.on("data", (data) => { output += data; });
    const timer = setTimeout(() => walker.kill(), 300_000);
    walker.on("exit", (code) => {
      clearTimeout(timer);
      const last = output.trim().split("\n").pop();
      if (code !== 0) reject(new Error(`visit-slides.mjs exited with ${code}: ${output.slice(-600)}`));
      else if (!last) reject(new Error("visit-slides.mjs printed nothing"));
      else resolve(JSON.parse(last));
    });
  });
}

// Collects the page's garbage every 100 ms while the walker walks, so the
// pictures nothing uses any more are gone unless something keeps them.
async function walkCollecting(cdp, reader, script, port, walks) {
  let walking = true;
  const collecting = (async () => {
    while (walking) {
      await cdp.send("HeapProfiler.collectGarbage", {}, reader.sessionId).catch(() => {});
      await sleep(100);
    }
  })();
  try {
    return await runWalker(script, port, walks, () => { walking = false; });
  } finally {
    walking = false;
    await collecting;
  }
}

// After the walker has left: the renderer's buffer partition as it is (as
// Measure-Performance.ps1 samples), then, after a collection, the DOM nodes,
// the picture resources in Blink's memory cache and the Blink heap's
// objects.
async function measure(cdp, reader, pid) {
  await sleep(500);
  const asLeft = await rendererAllocators(cdp, pid);
  await collectGarbage(cdp, reader.sessionId);
  const collected = await rendererAllocators(cdp, pid);
  const { nodes } = await cdp.send("Memory.getDOMCounters", {}, reader.sessionId);
  return { asLeft: asLeft.bufferPartition, nodes, pictures: collected.imageResources, blinkObjects: collected.blinkObjects };
}

test("paging through a deck of pictures with the memory walker", async (t) => {
  const deck = pictureDeck();
  const pictureEachMiB = deck.pictureMiB / SLIDES;
  const host = await startHost({ deck });
  const browser = await launchBrowser(findBrowser());
  const cdp = await connectCdp(browser.webSocketUrl);
  const linkFolder = mkdtempSync(path.join(os.tmpdir(), "leanslides-walker-"));
  try {
    const reader = await openReader(cdp, host.origin);
    await showDeck(reader, host.origin, deck, "pictures.pptx");
    const pid = await pageRendererPid(cdp, reader);
    // Every picture put on the stage is named for element timing, so the
    // page records which ones were painted.
    await reader.evaluate(`(() => {
      window.__painted = new Set();
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) if (entry.renderTime > 0) window.__painted.add(entry.identifier);
      }).observe({ type: "element", buffered: true });
      new MutationObserver(() => {
        for (const image of document.querySelectorAll("#stage [data-rendered-slide] img:not([elementtiming])")) {
          image.setAttribute("elementtiming", "slide " + image.closest("[data-rendered-slide]").dataset.renderedSlide);
        }
      }).observe(document.getElementById("stage"), { childList: true, subtree: true });
      return true;
    })()`);

    let script = WALKER;
    try {
      script = path.join(linkFolder, "visit-slides.mjs");
      symlinkSync(WALKER, script, "file");
    } catch {
      script = WALKER;
    }
    await t.test("visit-slides.mjs walks the deck when started through a symbolic link", async (t2) => {
      if (script === WALKER) t2.diagnostic("this system made no symbolic link; the walker ran from its own path");
      const walked = await walkCollecting(cdp, reader, script, browser.port, 1);
      assert.deepEqual([walked.slides, walked.walks], [SLIDES, 1]);
      assert.equal(await reader.evaluate(`document.querySelector("#stage [data-rendered-slide]").dataset.renderedSlide`),
        String(SLIDES - 1));
    });
    const once = await measure(cdp, reader, pid);

    await t.test("the walker waits until each slide's picture is painted before the next key", async () => {
      const painted = new Set(await reader.evaluate("[...window.__painted]"));
      const missed = [];
      for (let n = 1; n < SLIDES; n += 1) if (!painted.has(`slide ${n}`)) missed.push(n);
      assert.deepEqual(missed, [], `${missed.length} of ${SLIDES - 1} slides were left before their picture was painted`);
    });

    await reader.press("Home");
    await reader.evaluate(slideDrawn(0));
    const walked = await walkCollecting(cdp, reader, WALKER, browser.port, MORE_WALKS);
    assert.deepEqual([walked.slides, walked.walks], [SLIDES, MORE_WALKS]);
    const more = await measure(cdp, reader, pid);
    t.diagnostic(`after one walk: ${JSON.stringify(once)}; after ${MORE_WALKS} more: ${JSON.stringify(more)}; ` +
      `pictures ${deck.pictureMiB.toFixed(1)} MiB`);

    await t.test("the walker leaves no copies of the pictures in the renderer", async () => {
      // A walker that keeps them adds about a deck of pictures (in base64)
      // per walk; what is left uncollected of the last walk is far less.
      const grown = more.asLeft - once.asLeft;
      assert.ok(grown < deck.pictureMiB,
        `the renderer's buffer partition grew by ${grown.toFixed(1)} MiB over ${MORE_WALKS} more walks ` +
        `(${once.asLeft} -> ${more.asLeft} MiB; the pictures are ${deck.pictureMiB.toFixed(1)} MiB)`);
    });

    await t.test("after a collection the reader holds the same DOM after one walk and after four", async () => {
      // Both end on the last slide with the same thumbnails drawn.
      assert.ok(Math.abs(more.nodes - once.nodes) <= 20, `${once.nodes} DOM nodes after one walk, ${more.nodes} after four`);
    });

    await t.test("after a collection the renderer holds no more pictures than the stage and the thumbnails it keeps drawn", async () => {
      const strip = await reader.evaluate(`(() => {
        const items = document.querySelectorAll("#thumbList > li");
        return { height: document.getElementById("thumbs").clientHeight, pitch: items[1].offsetTop - items[0].offsetTop };
      })()`);
      // The thumbnails within the release margin above and below the strip,
      // and the stage. Each picture resource is a little larger than its
      // bytes.
      const kept = Math.ceil((2 * RELEASE_MARGIN + strip.height) / strip.pitch) + 2;
      // With a taller window or smaller thumbnails the margin could hold the
      // whole deck, and the bound would say nothing.
      assert.ok(kept <= SLIDES / 2, `${kept} of ${SLIDES} thumbnails fit in the release margin; the bound would not test anything`);
      const bound = 1 + kept * pictureEachMiB * 1.1;
      assert.ok(more.pictures <= bound,
        `${more.pictures} MiB of picture resources stay after a collection; at most ${kept} pictures of ` +
        `${pictureEachMiB.toFixed(2)} MiB should (${bound.toFixed(1)} MiB; the deck has ${deck.pictureMiB.toFixed(1)} MiB)`);
    });
  } finally {
    rmSync(linkFolder, { recursive: true, force: true });
    cdp.close();
    await browser.close();
    await host.close();
  }
});
