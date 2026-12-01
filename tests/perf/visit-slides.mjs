// Goes through every slide of the deck open in a running LeanSlides, one
// Page Down at a time, waiting for each slide to be drawn; with WALKS, goes
// back to the first slide (Home) and does it again that many times in all.
// LeanSlides must have been started with
//   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=PORT
// The keys are sent to the page through the DevTools protocol, not to the
// desktop, so nothing else on the screen receives them. Prints one JSON line:
// {"slides": n, "walks": w, "ms": total time}.
//
// It speaks the protocol itself and uses only the Runtime and Input domains
// (Node 22 or newer, for its WebSocket). A client that turns on the Network
// domain, as Playwright does for every page it attaches to, makes Chromium
// keep a copy of each response the page loads, and every visit loads the
// slide's picture again: that copy was most of the growth once measured
// "after five walks" (tests/perf/README.md).
//
//   node tests/perf/visit-slides.mjs PORT [WALKS]
import { pathToFileURL } from "node:url";
import { browserWebSocket, connectCdp, pressKey, sleep, slideDrawn } from "./headless.mjs";

// Attaches to the reader page and returns { evaluate, press, close }.
export async function attachToReader(port) {
  const cdp = await connectCdp(await browserWebSocket(port));
  let target = null;
  for (let attempt = 0; attempt < 80 && !target; attempt += 1) {
    const { targetInfos } = await cdp.send("Target.getTargets");
    target = targetInfos.find((info) => info.type === "page" && info.url.includes("reader.html")) || null;
    if (!target) await sleep(250);
  }
  if (!target) {
    cdp.close();
    throw new Error("no reader page");
  }
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
  const evaluate = async (expression) => {
    const result = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
    return result.result.value;
  };
  return { evaluate, press: (key) => pressKey(cdp, sessionId, key), close: () => cdp.close() };
}

// Walks the deck `walks` times; calls onWalk(walk, ms) after each walk.
export async function walkDeck(reader, walks, onWalk = async () => {}) {
  await reader.evaluate(`new Promise((resolve, reject) => {
    const started = performance.now();
    (function check() {
      if (document.querySelector("#stage [data-rendered-slide]")) resolve(true);
      else if (performance.now() - started > 30000) reject(new Error("no slide drawn"));
      else setTimeout(check, 50);
    })();
  })`);
  const count = await reader.evaluate(`document.querySelectorAll(".thumb[data-slide]").length`);
  const started = Date.now();
  for (let walk = 1; walk <= walks; walk += 1) {
    const walkStarted = Date.now();
    if (walk > 1) {
      await reader.press("Home");
      await reader.evaluate(slideDrawn(0));
    }
    for (let slide = 1; slide < count; slide += 1) {
      await reader.press("PageDown");
      await reader.evaluate(slideDrawn(slide));
    }
    await onWalk(walk, Date.now() - walkStarted);
  }
  return { slides: count, walks, ms: Date.now() - started };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.argv[2]);
  const walks = Number(process.argv[3] || 1);
  const reader = await attachToReader(port);
  const result = await walkDeck(reader, walks);
  console.log(JSON.stringify(result));
  // Closing the connection detaches from the page and leaves LeanSlides
  // running for the memory sample.
  reader.close();
  process.exit(0);
}
