// Start-up time and memory of the reader in headless Chromium on Linux,
// measured the way Measure-Performance.ps1 measures LeanSlides on Windows,
// for comparing two versions on one machine. The Windows figures in the
// README come from Measure-Performance.ps1, not from this script.
//
// Each launch starts a new headless Chromium with the host's browser
// arguments, serves the reader and one deck as the Windows host does
// (headless.mjs), and sends the deck. Recorded per launch:
//   - first slide: milliseconds from the "document" message to the drawn
//     slide 0, measured in the page;
//   - settled memory: private memory (RssAnon + VmSwap) of the browser and
//     every process under it, once three samples 500 ms apart agree within
//     1.5 MiB (at least 3 s, at most 12 s); resident shared memory beside it;
//   - the renderer's allocators from a memory-infra dump taken after that
//     (no garbage collection first).
// The "after N walks" cases run the walker (visit-slides.mjs, or --walker)
// once with N walks, sample while it runs for the highest figure, and
// measure after it has left, as on Windows.
//
// With --idle SECONDS, private memory is sampled once more that many seconds
// after the walk (or the first slide), with nothing but the memory dump in
// between: Chromium collects the garbage of the walk a few seconds after
// the page goes quiet, which can be after the settled sample.
//
//   node tests/perf/measure-walks.mjs [--walks 1,5,10] [--runs 3] [--idle 30] [--assets DIR] [--walker FILE]
//     [--inspect PATH] [--out artifacts/perf-linux/walks.json]
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { findBrowser, findInspect, loadDeck } from "../reader/fake-host.mjs";
import {
  connectCdp, launchBrowser, linuxTreeMemory, openReader, readDeckMedia, rendererAllocators, repository, settledMemory,
  showDeck, sleep, startHost,
} from "./headless.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback;
};
if (process.platform !== "linux") throw new Error("measure-walks.mjs reads /proc; on Windows use Measure-Performance.ps1.");
const walkCounts = option("--walks", "1,5,10").split(",").map(Number).filter((n) => n > 0);
const runs = Number(option("--runs", "3"));
const idleSeconds = Number(option("--idle", "0"));
const assets = path.resolve(option("--assets", path.join(repository, "assets")));
const walker = path.resolve(option("--walker", path.join(repository, "tests", "perf", "visit-slides.mjs")));
const inspect = option("--inspect", "") ? path.resolve(option("--inspect", "")) : findInspect();
const outFolder = path.join(repository, "artifacts", "perf-linux");
const outFile = path.resolve(option("--out", path.join(outFolder, "walks.json")));

const large = path.join(outFolder, "large.pptx");
if (!existsSync(large)) {
  mkdirSync(outFolder, { recursive: true });
  const made = spawnSync("python3", ["-I", path.join(repository, "tests", "perf", "make-perf-deck.py"), outFolder], { stdio: "inherit" });
  if (made.status !== 0) throw new Error("make-perf-deck.py failed");
}
const decks = {
  small: path.join(repository, "tests", "hosts", "fixtures", "smoke.pptx"),
  typical: path.join(repository, "tests", "corpus", "cache", "poi", "alterman_security.pptx"),
  large,
};
if (!existsSync(decks.typical)) throw new Error(`fetch the corpus first (node tests/corpus/fetch-corpus.mjs): ${decks.typical}`);

const loaded = new Map();
function deckFor(file) {
  if (!loaded.has(file)) {
    const deck = loadDeck(file, inspect);
    deck.media = readDeckMedia(deck);
    loaded.set(file, deck);
  }
  return loaded.get(file);
}

function runWalker(port, walks, onSample) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [walker, String(port), String(walks)], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (data) => { output += data; });
    child.stderr.on("data", (data) => { output += data; });
    const timer = setInterval(onSample, 500);
    const deadline = setTimeout(() => child.kill(), walks * 600_000);
    child.on("exit", (code) => {
      clearInterval(timer);
      clearTimeout(deadline);
      if (code === 0) resolve(JSON.parse(output.trim().split("\n").pop()));
      else reject(new Error(`the walker exited with ${code}: ${output.slice(-600)}`));
    });
  });
}

async function launch(name, file, walks) {
  const deck = deckFor(file);
  const host = await startHost({ assets, deck });
  const browser = await launchBrowser(findBrowser());
  const cdp = await connectCdp(browser.webSocketUrl);
  try {
    const reader = await openReader(cdp, host.origin);
    const firstSlideMs = await showDeck(reader, host.origin, deck, path.basename(file));
    let quietSince = Date.now();
    const record = { name, walks, firstSlideMs: Math.round(firstSlideMs) };
    if (walks) {
      // Memory settles after the deck opens before the walk starts, as the
      // walker on Windows connects only once the first slide is drawn.
      await settledMemory(() => linuxTreeMemory(browser.pid));
      let highest = 0;
      const walked = await runWalker(browser.port, walks, () => {
        highest = Math.max(highest, linuxTreeMemory(browser.pid).privateMiB);
      });
      quietSince = Date.now();
      record.walkMs = walked.ms;
      record.msPerSlide = Math.round(walked.ms / (walked.walks * walked.slides) * 10) / 10;
      record.highestDuringWalkMiB = highest;
    }
    const memory = await settledMemory(() => linuxTreeMemory(browser.pid));
    Object.assign(record, {
      settledMiB: memory.privateMiB, sharedMiB: memory.sharedMiB, rendererMiB: memory.rendererPrivateMiB,
      settled: memory.settled, renderer: await rendererAllocators(cdp, memory.rendererPid),
    });
    if (idleSeconds) {
      await sleep(Math.max(0, quietSince + idleSeconds * 1000 - Date.now()));
      record.afterIdleMiB = linuxTreeMemory(browser.pid).privateMiB;
    }
    return record;
  } finally {
    cdp.close();
    await browser.close();
    await host.close();
  }
}

const median = (values) => {
  const sorted = values.filter((value) => typeof value === "number").sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return Math.round((sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2) * 10) / 10;
};

const browserVersion = await (async () => {
  const browser = await launchBrowser(findBrowser());
  try {
    return (await (await fetch(`http://127.0.0.1:${browser.port}/json/version`)).json()).Browser;
  } finally {
    await browser.close();
  }
})();
const cpu = (/model name\s*:\s*(.+)/.exec(readFileSync("/proc/cpuinfo", "utf8")) || [0, "unknown"])[1];
const machine = {
  processor: cpu, logicalProcessors: os.cpus().length, memoryGiB: Math.round(os.totalmem() / 1073741824 * 10) / 10,
  os: `${os.type()} ${os.release()}`, browser: browserVersion, node: process.version,
};
console.error(`measure-walks: ${machine.processor}, ${machine.memoryGiB} GiB, ${machine.os}, ${machine.browser}`);

const cases = [
  { name: "small", file: decks.small, walks: 0 },
  { name: "typical", file: decks.typical, walks: 0 },
  { name: "large", file: decks.large, walks: 0 },
  ...walkCounts.map((walks) => ({ name: `large, after ${walks} walk${walks > 1 ? "s" : ""}`, file: decks.large, walks })),
];
const results = [];
for (const item of cases) {
  const launches = [];
  for (let run = 0; run < runs; run += 1) {
    const record = await launch(item.name, item.file, item.walks);
    launches.push(record);
    console.error(`  ${item.name} #${run + 1}: first slide ${record.firstSlideMs} ms, settled ${record.settledMiB} MiB` +
      (item.walks ? `, ${record.msPerSlide} ms a slide, highest ${record.highestDuringWalkMiB} MiB` : "") +
      `, buffer partition ${record.renderer.bufferPartition} MiB, Blink heap ${record.renderer.blinkGc} MiB` +
      (idleSeconds ? `, ${record.afterIdleMiB} MiB after ${idleSeconds} s` : ""));
    await sleep(500);
  }
  const pick = (key) => median(launches.map((record) => record[key]));
  const pickRenderer = (key) => median(launches.map((record) => record.renderer[key]));
  results.push({
    name: item.name, deck: path.basename(item.file), walks: item.walks, runs: launches.length,
    firstSlideMs: pick("firstSlideMs"), msPerSlide: pick("msPerSlide"), settledMiB: pick("settledMiB"),
    highestDuringWalkMiB: pick("highestDuringWalkMiB"), afterIdleMiB: pick("afterIdleMiB"), sharedMiB: pick("sharedMiB"),
    rendererMiB: pick("rendererMiB"),
    bufferPartitionMiB: pickRenderer("bufferPartition"), blinkHeapMiB: pickRenderer("blinkGc"), mallocMiB: pickRenderer("malloc"),
    decodedImagesMiB: pickRenderer("decodedImages"), unsettled: launches.filter((record) => !record.settled).length, launches,
  });
}

mkdirSync(path.dirname(outFile), { recursive: true });
writeFileSync(outFile, JSON.stringify({ machine, assets, walker, runsPerCase: runs, idleSeconds, cases: results }, null, 1));
const idleColumn = idleSeconds ? ` After ${idleSeconds} s |` : "";
const lines = [
  `| Case | First slide | ms a slide | Settled memory |${idleColumn} Shared memory | Renderer | Buffer partition | Blink heap | malloc | Decoded pictures |`,
  `| --- | ---: | ---: | ---: |${idleSeconds ? " ---: |" : ""} ---: | ---: | ---: | ---: | ---: | ---: |`,
  ...results.map((r) => `| ${r.name} | ${r.firstSlideMs} ms | ${r.msPerSlide ?? ""} | ${r.settledMiB} MiB |` +
    `${idleSeconds ? ` ${r.afterIdleMiB} MiB |` : ""} ${r.sharedMiB} MiB | ${r.rendererMiB} MiB | ${r.bufferPartitionMiB} MiB | ` +
    `${r.blinkHeapMiB} MiB | ${r.mallocMiB} MiB | ${r.decodedImagesMiB} MiB |`),
];
console.log(lines.join("\n"));
