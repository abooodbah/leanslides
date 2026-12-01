// Start-up time and memory of the reader in headless Chromium on Linux,
// measured the way Measure-Performance.ps1 measures LeanSlides on Windows,
// for comparing two versions on one machine. The Windows figures in the
// README come from Measure-Performance.ps1, not from this script.
//
// Each launch starts a new headless Chromium with the host's browser
// arguments, serves the reader and one deck as the Windows host does
// (headless.mjs), and sends the deck. The measuring connection finds the
// page's renderer and then detaches, so no DevTools client but the walker is
// attached while the page is walked and measured. Recorded per launch:
//   - first slide: milliseconds from the "document" message to the drawn
//     slide 0, measured in the page;
//   - memory 30 s after (--after): private memory (RssAnon + VmSwap) of the
//     browser and every process under it, that long after the first slide
//     or the end of the walk. Chromium collects the garbage of a walk a few
//     seconds after the page goes quiet, so this is the figure that says
//     whether memory grows with the walks;
//   - in the walk cases, the highest private memory during the walk and the
//     walker's page time a slide (until each slide is painted);
//   - the settled sample of the earlier figures: once three samples 500 ms apart
//     agree within 1.5 MiB (at least 3 s, at most 12 s), with resident
//     shared memory beside it;
//   - the page's renderer: its private memory 30 s after, and its allocators
//     from a memory-infra dump taken after that (no garbage collection first).
// The "after N walks" cases run the walker (visit-slides.mjs, or --walker)
// once with N walks.
//
//   node tests/perf/measure-walks.mjs [--walks 1,5,10] [--runs 3] [--after 30] [--assets DIR] [--walker FILE]
//     [--inspect PATH] [--out artifacts/perf-linux/walks.json]
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { findBrowser, findInspect, loadDeck } from "../reader/fake-host.mjs";
import {
  connectCdp, launchBrowser, linuxTreeMemory, openReader, pageRendererPid, readDeckMedia, rendererAllocators, repository,
  settledMemory, showDeck, sleep, startHost,
} from "./headless.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback;
};
if (process.platform !== "linux") throw new Error("measure-walks.mjs reads /proc; on Windows use Measure-Performance.ps1.");
if (Number(process.versions.node.split(".")[0]) < 22) {
  console.error(`measure-walks.mjs needs Node 22 or newer (for the walker's WebSocket); this is Node ${process.versions.node}.`);
  process.exit(2);
}
const walkCounts = option("--walks", "1,5,10").split(",").map(Number).filter((n) => n > 0);
const runs = Number(option("--runs", "3"));
const afterSeconds = Number(option("--after", "30"));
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
      const last = output.trim().split("\n").pop();
      if (code !== 0) reject(new Error(`the walker exited with ${code}: ${output.slice(-600)}`));
      else if (!last) reject(new Error("the walker printed nothing"));
      else {
        const walked = JSON.parse(last);
        if (walked.walks !== walks || !(walked.slides > 1)) reject(new Error(`the walker did not walk: ${last}`));
        else resolve(walked);
      }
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
    const pid = await pageRendererPid(cdp, reader);
    await cdp.send("Target.detachFromTarget", { sessionId: reader.sessionId });
    let quietSince = Date.now();
    const sample = () => linuxTreeMemory(browser.pid, pid);
    const record = { name, walks, firstSlideMs: Math.round(firstSlideMs) };
    if (walks) {
      // Memory settles after the deck opens before the walk starts, as the
      // walker on Windows connects only once the first slide is drawn.
      await settledMemory(sample);
      let peak = 0;
      const walked = await runWalker(browser.port, walks, () => { peak = Math.max(peak, sample().privateMiB); });
      quietSince = Date.now();
      Object.assign(record, {
        walkMs: walked.ms, msPerSlide: walked.msPerSlide ?? null,
        walkerMsPerSlide: Math.round(walked.ms / (walked.walks * walked.slides) * 10) / 10, peakDuringWalkMiB: peak,
      });
    }
    const settled = await settledMemory(sample);
    await sleep(Math.max(0, quietSince + afterSeconds * 1000 - Date.now()));
    const after = sample();
    Object.assign(record, {
      afterMiB: after.privateMiB, rendererAfterMiB: after.rendererPrivateMiB, settledMiB: settled.privateMiB,
      sharedMiB: settled.sharedMiB, settled: settled.settled, renderer: await rendererAllocators(cdp, pid),
    });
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
    console.error(`  ${item.name} #${run + 1}: first slide ${record.firstSlideMs} ms, ${record.afterMiB} MiB ${afterSeconds} s after` +
      (item.walks ? `, peak during walk ${record.peakDuringWalkMiB} MiB, page ${record.msPerSlide ?? "-"} ms a slide` : "") +
      `, settled ${record.settledMiB} MiB, renderer ${record.rendererAfterMiB} MiB, Blink heap ${record.renderer.blinkGc} MiB`);
    await sleep(500);
  }
  const pick = (key) => median(launches.map((record) => record[key]));
  const pickRenderer = (key) => median(launches.map((record) => record.renderer[key]));
  results.push({
    name: item.name, deck: path.basename(item.file), walks: item.walks, runs: launches.length,
    firstSlideMs: pick("firstSlideMs"), msPerSlide: pick("msPerSlide"), walkerMsPerSlide: pick("walkerMsPerSlide"),
    peakDuringWalkMiB: pick("peakDuringWalkMiB"), afterMiB: pick("afterMiB"), rendererAfterMiB: pick("rendererAfterMiB"),
    settledMiB: pick("settledMiB"), sharedMiB: pick("sharedMiB"),
    bufferPartitionMiB: pickRenderer("bufferPartition"), blinkHeapMiB: pickRenderer("blinkGc"), mallocMiB: pickRenderer("malloc"),
    decodedImagesMiB: pickRenderer("decodedImages"), unsettled: launches.filter((record) => !record.settled).length, launches,
  });
}

mkdirSync(path.dirname(outFile), { recursive: true });
writeFileSync(outFile, JSON.stringify({ machine, assets, walker, runsPerCase: runs, afterSeconds, cases: results }, null, 1));
const cell = (value, unit = "") => (value === null || value === undefined ? "" : `${value}${unit}`);
const lines = [
  `| Case | First slide | Page time a slide | Peak during walk | Memory ${afterSeconds} s after | Renderer ${afterSeconds} s after | ` +
    "Settled memory (earlier method) | Shared memory | Buffer partition | Blink heap | Decoded pictures |",
  "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ...results.map((r) => `| ${r.name} | ${cell(r.firstSlideMs, " ms")} | ${cell(r.msPerSlide, " ms")} | ${cell(r.peakDuringWalkMiB, " MiB")} | ` +
    `${cell(r.afterMiB, " MiB")} | ${cell(r.rendererAfterMiB, " MiB")} | ${cell(r.settledMiB, " MiB")} | ${cell(r.sharedMiB, " MiB")} | ` +
    `${cell(r.bufferPartitionMiB, " MiB")} | ${cell(r.blinkHeapMiB, " MiB")} | ${cell(r.decodedImagesMiB, " MiB")} |`),
];
console.log(lines.join("\n"));
