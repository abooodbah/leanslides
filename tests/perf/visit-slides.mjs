// Goes through every slide of the deck open in a running LeanSlides, one
// Page Down at a time, as a person paging through would: before the next
// key, the slide must be on the screen (its pictures decoded and a frame
// produced with them). With WALKS, goes back to the first slide (Home) and
// does it again that many times in all. LeanSlides must have been started
// with
//   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=PORT
// The keys are sent to the page through the DevTools protocol, not to the
// desktop, so nothing else on the screen receives them. The window must stay
// visible during the walk: the wait for a frame uses requestAnimationFrame,
// which does not run in a minimised or hidden window. Prints one JSON line,
// {"slides": n, "walks": w, "ms": total time, "msPerSlide": page time}, and
// exits 1 if it could not walk.
//
// It speaks the protocol itself and uses only the Target, Runtime and Input
// domains (Node 22 or newer, for its WebSocket). A client that turns on the
// Network domain, as Playwright does for every page it attaches to, makes
// Chromium keep a copy of each picture the page loads and then drops; every
// visit loads the slide's picture again. In headless Chromium on Linux those
// copies were most of the growth after one and five walks
// (tests/perf/README.md).
//
//   node tests/perf/visit-slides.mjs PORT [WALKS]
import { browserWebSocket, connectCdp, pressKey, sleep, slidePainted } from "./headless.mjs";

if (Number(process.versions.node.split(".")[0]) < 22) {
  console.error(`visit-slides.mjs needs Node 22 or newer (for its WebSocket); this is Node ${process.versions.node}.`);
  process.exit(2);
}

const port = Number(process.argv[2]);
const walks = Number(process.argv[3] || 1);
if (!(port > 0) || !(walks > 0)) {
  console.error("usage: node tests/perf/visit-slides.mjs PORT [WALKS]");
  process.exit(2);
}

const cdp = await connectCdp(await browserWebSocket(port));
let target = null;
for (let attempt = 0; attempt < 80 && !target; attempt += 1) {
  const { targetInfos } = await cdp.send("Target.getTargets");
  target = targetInfos.find((info) => info.type === "page" && info.url.includes("reader.html")) || null;
  if (!target) await sleep(250);
}
if (!target) {
  console.error("no reader page");
  process.exit(1);
}
const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
const evaluate = async (expression) => {
  const result = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  }
  return result.result.value;
};

await evaluate(`new Promise((resolve, reject) => {
  const started = performance.now();
  (function check() {
    if (document.querySelector("#stage [data-rendered-slide]")) resolve(true);
    else if (performance.now() - started > 30000) reject(new Error("no slide drawn"));
    else setTimeout(check, 50);
  })();
})`);
const count = await evaluate(`document.querySelectorAll(".thumb[data-slide]").length`);
if (!(count > 1)) {
  console.error(`the deck has ${count} slides; there is nothing to walk`);
  process.exit(1);
}
const started = Date.now();
let pageMs = 0;
for (let walk = 1; walk <= walks; walk += 1) {
  if (walk > 1) {
    await pressKey(cdp, sessionId, "Home");
    await evaluate(slidePainted(0));
  }
  for (let slide = 1; slide < count; slide += 1) {
    const pressed = Date.now();
    await pressKey(cdp, sessionId, "PageDown");
    await evaluate(slidePainted(slide));
    pageMs += Date.now() - pressed;
  }
}
console.log(JSON.stringify({
  slides: count, walks, ms: Date.now() - started, msPerSlide: Math.round(pageMs / (walks * (count - 1)) * 10) / 10,
}));
// Closing the connection detaches from the page and leaves LeanSlides
// running for the memory sample.
cdp.close();
process.exit(0);
