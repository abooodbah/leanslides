// Paging again and again through a deck of pictures, as the Windows memory
// measurement does with tests/perf/visit-slides.mjs, must leave no picture
// bytes behind in the renderer. The deck is made here: 60 slides, each with
// its own 640 x 480 picture of noise (about 0.9 MB, so it does not
// compress), served the way the Windows host serves it (no-store). Each
// visit loads the slide's picture again, and the thumbnails far from the
// current slide are dropped, so pictures of earlier visits become garbage;
// the test collects garbage while the walker runs, so whatever still holds
// those pictures shows in the renderer's buffer partition afterwards.
//
//   node --test tests/reader/paging-memory.test.mjs
//
// It needs a Chromium-based browser (see fake-host.mjs) and Node 22.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import zlib from "node:zlib";
import { findBrowser, repository } from "./fake-host.mjs";
import { connectCdp, launchBrowser, openReader, rendererAllocators, showDeck, sleep, slideDrawn, startHost } from "../perf/headless.mjs";

const SLIDES = 60;
const MORE_WALKS = 3;
const EMU = 12700;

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

// A 640 x 480 RGB PNG of pseudo-random noise, different for each seed.
function noisePng(seed, width = 640, height = 480) {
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
  return {
    index: { ok: true, kind: "pptx", slideWidth: 12192000, slideHeight: 6858000, slideCount: SLIDES, features: [] },
    detailsText: JSON.stringify({ slides: details, features: [] }),
    slides,
    media,
    pictureMiB: [...media.values()].reduce((sum, item) => sum + item.body.length, 0) / 1048576,
  };
}

// Runs the walker; onDone is called when it prints its result, which it
// does before it leaves the page.
function runWalker(port, walks, onDone) {
  return new Promise((resolve, reject) => {
    const walker = spawn(process.execPath, [path.join(repository, "tests", "perf", "visit-slides.mjs"), String(port), String(walks)],
      { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    walker.stdout.on("data", (data) => {
      output += data;
      onDone();
    });
    walker.stderr.on("data", (data) => { output += data; });
    const timer = setTimeout(() => walker.kill(), 120_000);
    walker.on("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(JSON.parse(output.trim().split("\n").pop()));
      else reject(new Error(`visit-slides.mjs exited with ${code}: ${output.slice(-600)}`));
    });
  });
}

test("paging through a deck of pictures again and again leaves no picture bytes in the renderer", async (t) => {
  const deck = pictureDeck();
  const host = await startHost({ deck });
  const browser = await launchBrowser(findBrowser());
  const cdp = await connectCdp(browser.webSocketUrl);
  try {
    const reader = await openReader(cdp, host.origin);
    await showDeck(reader, host.origin, deck, "pictures.pptx");

    // Garbage is collected while the walker walks, so pictures nothing uses
    // any more are gone unless something keeps them.
    const walk = async (walks) => {
      let walking = true;
      const collecting = (async () => {
        while (walking) {
          await cdp.send("HeapProfiler.collectGarbage", {}, reader.sessionId).catch(() => {});
          await sleep(300);
        }
      })();
      const walked = await runWalker(browser.port, walks, () => { walking = false; }).finally(() => { walking = false; });
      await collecting;
      assert.deepEqual([walked.slides, walked.walks], [SLIDES, walks]);
      assert.equal(await reader.evaluate(`document.querySelector("#stage [data-rendered-slide]").dataset.renderedSlide`),
        String(SLIDES - 1));
      // Measured as tests/perf/Measure-Performance.ps1 does: after the
      // walker has left, without collecting garbage again.
      await sleep(500);
      return rendererAllocators(cdp);
    };

    // One walk, then back to the first slide and three more: both end on
    // the last slide with the same thumbnails drawn.
    const once = await walk(1);
    assert.notEqual(once.bufferPartition, null, "the memory dump names the buffer partition");
    await reader.press("Home");
    await reader.evaluate(slideDrawn(0));
    const more = await walk(MORE_WALKS);

    // Each walk loads every picture again (the host sends no-store), so a
    // walker that keeps them adds about one deck of pictures per walk.
    const grown = more.bufferPartition - once.bufferPartition;
    t.diagnostic(`buffer partition after one walk ${once.bufferPartition} MiB, after ${MORE_WALKS} more ${more.bufferPartition} MiB`);
    assert.ok(grown < deck.pictureMiB / 4,
      `the renderer's buffer partition grew by ${grown.toFixed(1)} MiB over ${MORE_WALKS} more walks ` +
      `(${once.bufferPartition} -> ${more.bufferPartition} MiB; the pictures are ${deck.pictureMiB.toFixed(1)} MiB)`);
  } finally {
    cdp.close();
    await browser.close();
    await host.close();
  }
});
