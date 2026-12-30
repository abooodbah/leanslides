// The reader in a headless Chromium driven over the bare DevTools protocol,
// for memory measurements. It serves assets/ and one deck the way the
// Windows host does (docs/HOST.md, with the host's Cache-Control: no-store),
// and it never enables the Network domain: Chromium's network agent keeps
// the bytes of every response the page loads while a DevTools client has
// that domain on, which is the memory being measured.
//
// Used by measure-walks.mjs and tests/reader/paging-memory.test.mjs.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// The WebView2 browser arguments of docs/HOST.md.
export const HOST_BROWSER_ARGUMENTS = [
  "--disable-background-networking", "--disable-component-update", "--disable-sync", "--no-first-run",
  "--disk-cache-size=1048576", "--media-cache-size=1048576", "--disable-gpu", "--disable-software-rasterizer",
  "--enable-features=NetworkServiceInProcess2", "--disable-features=StorageServiceOutOfProcess",
];

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2",
};

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Every picture a deck read by leanslides-inspect names, read once.
export function readDeckMedia(deck) {
  const media = new Map();
  const folder = mkdtempSync(path.join(os.tmpdir(), "leanslides-media-"));
  try {
    for (const id of deck.named) {
      const out = path.join(folder, "media.bin");
      const run = spawnSync(deck.tool, ["--media", id, "--media-out", out, deck.file], { encoding: "utf8" });
      if (run.status === 0) media.set(id, { body: readFileSync(out), type: run.stdout.trim() });
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  return media;
}

// An HTTP server on 127.0.0.1 that answers as the Windows host does for one
// deck: { index, detailsText, slides: [{ text }], media: Map(id -> { body, type }) }.
export async function startHost({ assets = path.join(repository, "assets"), deck }) {
  const common = { "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" };
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    const answer = (status, body, type) => {
      response.writeHead(status, type ? { ...common, "Content-Type": type } : common);
      response.end(body);
    };
    const address = /^\/deck\/1\/1\/(.*)$/.exec(url.pathname);
    if (address) {
      const rest = address[1];
      const slide = /^slide\/(0|[1-9]\d*)\.json$/.exec(rest);
      if (rest === "index.json") return answer(200, JSON.stringify(deck.index), "application/json");
      if (rest === "details.json") return answer(200, deck.detailsText, "application/json");
      if (slide && deck.slides[Number(slide[1])]) return answer(200, deck.slides[Number(slide[1])].text, "application/json");
      const picture = rest === "media" ? deck.media.get(url.searchParams.get("id")) : null;
      if (picture) return answer(200, picture.body, picture.type);
      return answer(404, "");
    }
    const relative = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    const file = path.join(assets, relative);
    if (!/^[A-Za-z0-9._\-/]+$/.test(relative) || relative.includes("..") || !existsSync(file)) return answer(404, "");
    return answer(200, readFileSync(file), CONTENT_TYPES[path.extname(file)] || "application/octet-stream");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}

// A DevTools protocol client over one WebSocket (Node 22 or newer).
export async function connectCdp(webSocketUrl) {
  if (typeof WebSocket !== "function") throw new Error("Node 22 or newer is needed (global WebSocket).");
  const socket = new WebSocket(webSocketUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", () => reject(new Error(`cannot connect to ${webSocketUrl}`)), { once: true });
  });
  let lastId = 0;
  const pending = new Map();
  const listeners = new Set();
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id !== undefined && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(`${message.error.message} (${message.error.code})`));
      else resolve(message.result);
    } else {
      listeners.forEach((listener) => listener(message));
    }
  });
  socket.addEventListener("close", () => {
    pending.forEach(({ reject }) => reject(new Error("DevTools connection closed")));
    pending.clear();
  });
  return {
    send(method, params = {}, sessionId = undefined) {
      return new Promise((resolve, reject) => {
        lastId += 1;
        pending.set(lastId, { resolve, reject });
        socket.send(JSON.stringify({ id: lastId, method, params, ...(sessionId ? { sessionId } : {}) }));
      });
    },
    listen(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close() {
      socket.close();
    },
  };
}

// The browser's DevTools WebSocket address on a port, waiting for it.
export async function browserWebSocket(port, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (response.ok) return (await response.json()).webSocketDebuggerUrl;
    } catch {
      // Not listening yet.
    }
    if (Date.now() > deadline) throw new Error(`no DevTools port ${port}`);
    await sleep(250);
  }
}

// A headless Chromium with the host's browser arguments and a DevTools port.
export async function launchBrowser(executable, { port = 0, width = 1120, height = 820 } = {}) {
  const profile = mkdtempSync(path.join(os.tmpdir(), "leanslides-profile-"));
  const args = [
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-default-browser-check",
    `--window-size=${width},${height}`, "--hide-scrollbars", "--mute-audio", ...HOST_BROWSER_ARGUMENTS,
  ];
  // Chromium refuses to run as root with its sandbox.
  if (process.platform === "linux" && process.getuid && process.getuid() === 0) args.push("--no-sandbox");
  if (!/headless_shell|chrome-headless-shell/.test(executable)) args.push("--headless");
  args.push("about:blank");
  const child = spawn(executable, args, { stdio: ["ignore", "ignore", "pipe"] });
  const webSocketUrl = await new Promise((resolve, reject) => {
    let text = "";
    const timer = setTimeout(() => reject(new Error(`the browser did not start: ${text.slice(-400)}`)), 30_000);
    child.stderr.on("data", (chunk) => {
      text += chunk;
      const found = /DevTools listening on (ws:\/\/\S+)/.exec(text);
      if (found) {
        clearTimeout(timer);
        resolve(found[1]);
      }
    });
    child.on("exit", () => reject(new Error(`the browser exited: ${text.slice(-400)}`)));
  });
  child.stderr.resume();
  return {
    process: child,
    pid: child.pid,
    webSocketUrl,
    port: Number(new URL(webSocketUrl).port),
    async close() {
      if (child.exitCode === null) {
        const exited = new Promise((resolve) => child.once("exit", resolve));
        child.kill();
        await Promise.race([exited, sleep(5000)]);
      }
      try {
        rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // A browser process that has not let go of its profile yet leaves
        // a temporary folder behind; that is not a test failure.
      }
    },
  };
}

const BRIDGE = `(() => {
  const listeners = [];
  window.__hostPosts = [];
  window.chrome = window.chrome || {};
  window.chrome.webview = {
    postMessage(text) {
      window.__hostPosts.push(JSON.parse(text));
      if (window.__hostPosts.length > 64) window.__hostPosts.splice(0, 32);
    },
    addEventListener(type, listener) { if (type === "message") listeners.push(listener); },
    removeEventListener() {}
  };
  window.__deliver = (message) => listeners.forEach((listener) => listener({ data: message }));
})();`;

// Opens the reader in the browser's first page, with a stand-in for the
// WebView2 bridge, and returns { evaluate(expression), sessionId }.
export async function openReader(cdp, origin) {
  const { targetInfos } = await cdp.send("Target.getTargets");
  const target = targetInfos.find((info) => info.type === "page");
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
  const evaluate = async (expression) => {
    const result = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
    return result.result.value;
  };
  await cdp.send("Page.enable", {}, sessionId);
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: BRIDGE }, sessionId);
  await cdp.send("Page.navigate", { url: `${origin}/reader.html` }, sessionId);
  const deadline = Date.now() + 20_000;
  while (!(await evaluate("!!(window.__hostPosts && window.__hostPosts.some((post) => post.type === 'ready'))").catch(() => false))) {
    if (Date.now() > deadline) throw new Error("the reader did not post ready");
    await sleep(50);
  }
  return { evaluate, sessionId, press: (key) => pressKey(cdp, sessionId, key) };
}

// Resolves when the stage shows slide `number`, without keeping any handle.
export function slideDrawn(number, timeoutMs = 30_000) {
  return `new Promise((resolve, reject) => {
    const selector = '#stage [data-rendered-slide="${number}"]';
    if (document.querySelector(selector)) return resolve(true);
    const observer = new MutationObserver(() => {
      if (document.querySelector(selector)) {
        observer.disconnect();
        clearTimeout(timer);
        resolve(true);
      }
    });
    const timer = setTimeout(() => {
      observer.disconnect();
      reject(new Error("slide ${number} was not drawn"));
    }, ${timeoutMs});
    observer.observe(document.getElementById("stage"), { childList: true, subtree: true });
  })`;
}

// Resolves when the stage shows slide `number` and it is on the screen: its
// pictures are decoded and the page has produced a frame with them, as a
// person paging through would see it. Keeps no handle.
export function slidePainted(number, timeoutMs = 30_000) {
  return `new Promise((resolve, reject) => {
    const selector = '#stage [data-rendered-slide="${number}"]';
    const timer = setTimeout(() => {
      observer.disconnect();
      reject(new Error("slide ${number} was not painted"));
    }, ${timeoutMs});
    const painted = (slide) => {
      observer.disconnect();
      Promise.all(Array.from(slide.querySelectorAll("img"), (image) => image.decode().catch(() => {})))
        .then(() => new Promise((frame) => requestAnimationFrame(() => requestAnimationFrame(frame))))
        .then(() => {
          clearTimeout(timer);
          resolve(true);
        });
    };
    const observer = new MutationObserver(() => {
      const slide = document.querySelector(selector);
      if (slide) painted(slide);
    });
    const found = document.querySelector(selector);
    if (found) painted(found);
    else observer.observe(document.getElementById("stage"), { childList: true, subtree: true });
  })`;
}

// Collects garbage in the page's renderer, twice, as a heap snapshot does.
export async function collectGarbage(cdp, sessionId) {
  await cdp.send("HeapProfiler.collectGarbage", {}, sessionId);
  await sleep(200);
  await cdp.send("HeapProfiler.collectGarbage", {}, sessionId);
  await sleep(300);
}

const KEY_CODES = { Home: 36, End: 35, PageDown: 34, PageUp: 33 };

// Presses a key in the page, as the keyboard would.
export async function pressKey(cdp, sessionId, key) {
  const event = { key, code: key, windowsVirtualKeyCode: KEY_CODES[key], nativeVirtualKeyCode: KEY_CODES[key] };
  await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...event }, sessionId);
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...event }, sessionId);
}

// Sends the deck as the Windows host does and waits for the first slide.
// Returns the milliseconds from the message to the drawn slide.
export async function showDeck(reader, origin, deck, fileName) {
  const message = {
    type: "document", tab: 1, generation: 1, fileName, displayPath: fileName,
    deckUrl: `${origin}/deck/1/1/`, coreMs: 0, index: deck.index,
  };
  return reader.evaluate(`(() => {
    const started = performance.now();
    window.__deliver(${JSON.stringify(message)});
    return ${slideDrawn(0)}.then(() => performance.now() - started);
  })()`);
}

// Every process's allocators from one memory-infra dump, as
// [{ pid, allocators }]. The dump does not run a garbage collection first.
async function memoryDumps(cdp) {
  const events = [];
  let finished;
  const complete = new Promise((resolve) => { finished = resolve; });
  const stop = cdp.listen((message) => {
    if (message.method === "Tracing.dataCollected") events.push(...message.params.value);
    if (message.method === "Tracing.tracingComplete") finished();
  });
  try {
    await cdp.send("Tracing.start", {
      traceConfig: {
        includedCategories: ["disabled-by-default-memory-infra"], excludedCategories: ["*"],
        memoryDumpConfig: { triggers: [] },
      },
      transferMode: "ReportEvents",
    });
    await cdp.send("Tracing.requestMemoryDump", { deterministic: false, levelOfDetail: "detailed" });
    await cdp.send("Tracing.end");
    await complete;
  } finally {
    stop();
  }
  return events.filter((event) => event.ph === "v" && event.args?.dumps?.allocators)
    .map((event) => ({ pid: event.pid, allocators: event.args.dumps.allocators }));
}

function allocatorMiB(allocators, name) {
  const value = allocators[name]?.attrs?.size?.value;
  return value === undefined ? null : Math.round(parseInt(value, 16) / 1048576 * 10) / 10;
}

const MARKER_MIB = 48;

// The process id of the renderer that runs the reader's page. A browser can
// have several renderers (a full Chrome has spare and extension ones), so
// the page holds a 48 MiB array buffer while one dump is taken, and the
// renderer is the one process whose array buffer partition holds it. The
// buffer is freed before this returns.
export async function pageRendererPid(cdp, reader) {
  await reader.evaluate(`(window.__rendererMarker = new Uint8Array(${MARKER_MIB} * 1048576).fill(1), true)`);
  try {
    const dumps = await memoryDumps(cdp);
    const holders = dumps.filter((dump) => (allocatorMiB(dump.allocators, "partition_alloc/partitions/array_buffer") ?? 0) >= MARKER_MIB);
    if (holders.length !== 1) {
      throw new Error(`the page's renderer is not one process: ${holders.length} of ${dumps.length} dumps hold the marker`);
    }
    return holders[0].pid;
  } finally {
    // Transferring the buffer away detaches it and frees its memory at
    // once, without waiting for a garbage collection.
    await reader.evaluate("(window.__rendererMarker.buffer.transfer(0), delete window.__rendererMarker, true)");
  }
}

// The allocators of the renderer `pid` from one memory-infra dump, in MiB.
// The dump does not run a garbage collection first.
export async function rendererAllocators(cdp, pid) {
  const dumps = await memoryDumps(cdp);
  const renderer = dumps.find((dump) => dump.pid === pid);
  if (!renderer) throw new Error(`no memory dump of renderer ${pid} (processes ${dumps.map((dump) => dump.pid).join(", ")})`);
  const size = (name) => allocatorMiB(renderer.allocators, name);
  return {
    pid,
    partitionAlloc: size("partition_alloc"),
    bufferPartition: size("partition_alloc/partitions/buffer"),
    blinkGc: size("blink_gc"),
    blinkObjects: size("blink_gc/main/allocated_objects"),
    imageResources: size("web_cache/Image_resources"),
    malloc: size("malloc"),
    v8: size("v8"),
    decodedImages: size("cc/image_memory"),
    tiles: size("cc/tile_memory"),
    discardable: size("discardable"),
  };
}

// Private memory of a process tree on Linux (RssAnon + VmSwap of the root
// and every process under it), its resident shared memory, and the private
// memory of the renderer `rendererPid`, in MiB. The tracing service a memory
// dump starts is left out.
export function linuxTreeMemory(rootPid, rendererPid = 0) {
  const children = new Map();
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = readFileSync(`/proc/${name}/stat`, "utf8");
      const parent = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(Number(name));
    } catch {
      // The process has gone.
    }
  }
  const processes = [];
  const queue = [rootPid];
  while (queue.length) {
    const pid = queue.shift();
    (children.get(pid) || []).forEach((child) => queue.push(child));
    try {
      const status = readFileSync(`/proc/${pid}/status`, "utf8");
      const command = readFileSync(`/proc/${pid}/cmdline`, "utf8");
      if (/tracing\.mojom\.TracingService/.test(command)) continue;
      const kib = (key) => Number((new RegExp(`^${key}:\\s+(\\d+)`, "m").exec(status) || [0, 0])[1]);
      processes.push({ pid, privateMiB: (kib("RssAnon") + kib("VmSwap")) / 1024, sharedMiB: kib("RssShmem") / 1024 });
    } catch {
      // The process has gone.
    }
  }
  const total = (list, key) => Math.round(list.reduce((sum, item) => sum + item[key], 0) * 10) / 10;
  return {
    privateMiB: total(processes, "privateMiB"), sharedMiB: total(processes, "sharedMiB"),
    rendererPrivateMiB: total(processes.filter((item) => item.pid === rendererPid), "privateMiB"),
  };
}

// Samples every 500 ms until three samples agree within 1.5 MiB (at least
// 3 s, at most 12 s), as Measure-Performance.ps1 does on Windows.
export async function settledMemory(sample) {
  const values = [];
  const started = Date.now();
  for (;;) {
    const current = sample();
    values.push(current.privateMiB);
    const last = values.slice(-3);
    const elapsed = Date.now() - started;
    if (elapsed >= 3000 && last.length === 3 && Math.max(...last) - Math.min(...last) <= 1.5) return { ...current, settled: true };
    if (elapsed >= 12_000) return { ...current, settled: false };
    await sleep(500);
  }
}
