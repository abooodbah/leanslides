// The remembered place (docs/HOST.md, "Reading positions"): a deck opens on
// the slide the host remembers for it, without drawing another slide first,
// and the settings panel can forget every place.
//
//   node --test tests/reader/places.test.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, test } from "node:test";
import { deliver, launch, loadDeck, openReader, ORIGIN, repository, waitForRendered } from "./fake-host.mjs";

const SMOKE = path.join(repository, "tests", "hosts", "fixtures", "smoke.pptx");
const HOST = { type: "host", platform: "windows", version: "0.3.1", tabs: true,
  editor: { kind: "powerpoint", label: "Open in PowerPoint" } };

let browser;
let smoke;
before(async () => {
  browser = await launch();
  smoke = loadDeck(SMOKE);
});
after(async () => {
  await browser?.close();
});

// The smoke deck's slides repeated, so that slide 60 is far down the strip.
function longDeck(count) {
  const details = JSON.parse(smoke.detailsText);
  return { ...smoke, index: { ...smoke.index, slideCount: count },
    slides: Array.from({ length: count }, (_, n) => smoke.slides[n % smoke.slides.length]),
    detailsText: JSON.stringify({ ...details,
      slides: Array.from({ length: count }, (_, n) => ({ ...details.slides[n % details.slides.length], index: n })) }) };
}

async function openHost(options) {
  const reader = await openReader(browser, options);
  const { page, state } = reader;
  await deliver(page, HOST);
  reader.requests = [];
  page.on("request", (request) => {
    const match = /\/deck\/\d+\/\d+\/(.*)$/.exec(request.url());
    if (match) reader.requests.push(match[1]);
  });
  // The document message as the hosts send it, with the remembered slide.
  reader.show = async (deck, { tab = 1, generation = 1, place, first } = {}) => {
    Object.assign(state, { deck, tab, generation });
    reader.requests.length = 0;
    await page.evaluate(() => { window.__hostPosts.length = 0; });
    await deliver(page, { type: "document", tab, generation, fileName: "deck.pptx", displayPath: "C:\\deck.pptx",
      deckUrl: `${ORIGIN}/deck/${tab}/${generation}/`, coreMs: 0, index: deck.index,
      ...(place === undefined ? {} : { place }), ...(first === undefined ? {} : { first }) });
    return waitForRendered(page);
  };
  return reader;
}

async function finish(reader) {
  assert.deepEqual(await reader.page.evaluate(() => window.__cspViolations), []);
  assert.deepEqual(reader.state.offOrigin, []);
  await reader.context.close();
}

test("a deck opens on its remembered slide and draws no other slide first", async () => {
  const reader = await openHost();
  const { page } = reader;
  const first = await reader.show(longDeck(120), { place: 60 });
  assert.equal(first.slide, 60, "the first slide drawn is the remembered one");
  assert.match(await page.textContent("#slideCounter"), /61.*120/);
  assert.equal(reader.requests[0], "slide/60.json", "it is also the first one asked for");
  await page.waitForFunction(() => document.querySelector('.thumb[data-slide="60"]').dataset.drawn === "yes");
  assert.ok(!reader.requests.includes("slide/0.json"), "the top of the strip is not drawn");
  const seen = await page.evaluate(() => {
    const strip = document.getElementById("thumbs").getBoundingClientRect();
    const item = document.querySelector(".thumb[aria-current='true']").getBoundingClientRect();
    return item.top >= strip.top && item.bottom <= strip.bottom;
  });
  assert.ok(seen, "the strip shows the current slide's thumbnail");
  await finish(reader);
});

test("a slide sent with the deck is drawn without asking for it", async () => {
  const reader = await openHost();
  const model = (n) => ({ slide: n, model: smoke.slides[n].model });
  assert.equal((await reader.show(smoke, { tab: 1, place: 1, first: model(1) })).slide, 1);
  await reader.page.waitForFunction(() => document.querySelectorAll('.thumb[data-drawn="yes"]').length === 3);
  assert.deepEqual(reader.requests.filter((name) => name.startsWith("slide/")).sort(), ["slide/0.json", "slide/2.json"]);
  // Not the slide this tab is on: it is asked for as before.
  await reader.show(smoke, { tab: 1, generation: 2, place: 1, first: model(0) });
  assert.equal(await reader.page.evaluate(() => window.__hostPosts.find((post) => post.type === "rendered").slide), 1);
  let tab = 2;
  for (const first of [null, 3, {}, { slide: "0", model: {} }, { slide: 0 }]) {
    assert.equal((await reader.show(smoke, { tab, first })).slide, 0, JSON.stringify(first));
    tab += 1;
  }
  await finish(reader);
});

test("a place past the end opens the last slide, and one that is no slide number the first", async () => {
  const reader = await openHost();
  assert.equal((await reader.show(smoke, { tab: 1, place: 40 })).slide, 2);
  let tab = 2;
  for (const place of [-1, 1.5, "2", null, {}, Number.NaN]) {
    assert.equal((await reader.show(smoke, { tab, place })).slide, 0, `place ${JSON.stringify(place)}`);
    tab += 1;
  }
  await finish(reader);
});

test("a tab's own view and a reload win over the remembered place", async () => {
  const reader = await openHost();
  const { page } = reader;
  await reader.show(smoke, { tab: 1, place: 2 });
  await page.keyboard.press("Home");
  await waitForRendered(page, 0);
  assert.equal((await reader.show(smoke, { tab: 1, generation: 2, place: 2 })).slide, 0, "after a reload");
  assert.equal((await reader.show(smoke, { tab: 2, place: 1 })).slide, 1, "another tab has its own place");
  assert.equal((await reader.show(smoke, { tab: 1, generation: 3, place: 2 })).slide, 0, "after a tab switch");
  await finish(reader);
});

test("Present still starts at the first slide, and Shift+F5 at the remembered one", async () => {
  const reader = await openHost();
  const { page } = reader;
  await reader.show(smoke, { place: 2 });
  await page.evaluate(() => { window.__hostPosts.length = 0; });
  await page.keyboard.press("F5");
  assert.equal((await waitForRendered(page)).slide, 0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("End");
  await waitForRendered(page, 2);
  await page.keyboard.press("Shift+F5");
  assert.equal(await page.evaluate(() => document.querySelector("#stage [data-rendered-slide]").dataset.renderedSlide), "2");
  await finish(reader);
});

test("the settings say what is kept and forget every place", async () => {
  const words = {
    en: ["Reading positions", /last slide you saw.*on this computer only.*no file names/i, "Forget all reading positions", "LeanSlides forgot all reading positions."],
    "zh-CN": ["阅读位置", /只保存在这台电脑上/, "清除所有阅读位置", "LeanSlides 已清除所有阅读位置。"],
    ja: ["読書位置", /このコンピューターだけ/, "すべての読書位置を消去", "LeanSlides はすべての読書位置を消去しました。"],
    ru: ["Места чтения", /только на этом компьютере/, "Забыть все места чтения", "LeanSlides забыл все места чтения."],
  };
  for (const [language, [label, note, button, done]] of Object.entries(words)) {
    const reader = await openHost();
    const { page } = reader;
    await deliver(page, { ...HOST, language });
    await reader.show(smoke);
    await page.click("#settingsButton");
    assert.equal(await page.locator("#settingsPlacesLabel").textContent({ timeout: 2000 }), label);
    assert.match(await page.textContent("#settingsPlacesNote"), note);
    assert.equal(await page.textContent("#clearPlaces"), button);
    await page.evaluate(() => { window.__hostPosts.length = 0; });
    await page.click("#clearPlaces");
    assert.deepEqual(await page.evaluate(() => window.__hostPosts), [{ type: "clearPlaces" }]);
    assert.ok(!(await page.isVisible("#statusToast")), "nothing is claimed before the host has done it");
    await deliver(page, { type: "placesCleared" });
    assert.equal(await page.textContent("#statusToast"), done);
    assert.ok(await page.isVisible("#statusToast"));
    await finish(reader);
  }
});

// The first slide waits for the preset shapes, so on Windows they are asked for
// with the page's scripts, not only once these run, and only once.
test("the preset shapes are asked for once, with the page's scripts", async () => {
  const reader = await openHost();
  const loads = await reader.page.evaluate(() => performance.getEntriesByType("resource")
    .map((entry) => ({ name: new URL(entry.name).pathname, by: entry.initiatorType })));
  assert.deepEqual(loads.filter((entry) => entry.name === "/presets.json"), [{ name: "/presets.json", by: "link" }]);
  await finish(reader);
});

test("the page is not drawn before the host says what to show, and is after a wait", async () => {
  const reader = await openReader(browser);
  const { page } = reader;
  const shown = () => page.evaluate(() => getComputedStyle(document.body).display !== "none");
  assert.equal(await shown(), false, "the empty page is not drawn first");
  await deliver(page, HOST);
  assert.equal(await shown(), false, "the host has not said what to show");
  await page.waitForFunction(() => getComputedStyle(document.body).display !== "none");
  assert.equal(await page.isVisible("#openButton"), true, "a slow file leaves the empty page with its buttons");
  await finish(reader);
  const second = await openReader(browser);
  await deliver(second.page, { type: "empty", recent: [] });
  assert.equal(await second.page.isVisible("#statePane"), true);
  await finish(second);
});
