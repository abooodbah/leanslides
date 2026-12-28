// Each tab keeps its own place: the slide being read, the zoom and the scroll
// position. The Windows host has one reader for every tab and sends the whole
// document again each time a tab is selected (ActivateTab in App.cpp), so the
// reader has to remember where each tab was.
//
//   node --test tests/reader/tab-view.test.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, test } from "node:test";
import { deliver, launch, loadDeck, openReader, repository, showDeck, waitForRendered } from "./fake-host.mjs";

const SMOKE = path.join(repository, "tests", "hosts", "fixtures", "smoke.pptx");
const HOST = { type: "host", platform: "windows", version: "0.3.0", tabs: true,
  editor: { kind: "powerpoint", label: "Open in PowerPoint" } };
const TABS = [1, 2].map((id) => ({ id, name: `deck${id}.pptx`, path: `C:\\decks\\deck${id}.pptx` }));

let browser;
let smoke;
before(async () => {
  browser = await launch();
  smoke = loadDeck(SMOKE);
});
after(async () => {
  await browser?.close();
});

// What the host does when a tab is selected or a file is opened in a new one:
// the tab list, then that tab's document under its next generation.
async function openHost(options) {
  const reader = await openReader(browser, options);
  const generations = new Map();
  await deliver(reader.page, HOST);
  reader.show = async (tab, { deck = smoke, tabs = TABS } = {}) => {
    generations.set(tab, (generations.get(tab) || 0) + 1);
    await deliver(reader.page, { type: "tabs", active: tab, tabs });
    await showDeck(reader, deck, { tab, generation: generations.get(tab) });
  };
  return reader;
}

// The slide on the stage, once the reader has drawn the document it was sent.
async function shownSlide(page) {
  return page.evaluate(() => Number(document.querySelector("#stage [data-rendered-slide]").dataset.renderedSlide));
}

async function goTo(reader, slide) {
  await reader.page.click(`.thumb[data-slide="${slide}"] .thumb-button`);
  await waitForRendered(reader.page, slide);
}

async function view(page) {
  return page.evaluate(() => {
    const stage = document.getElementById("stage");
    return { zoom: document.getElementById("zoomValue").textContent,
      left: stage.scrollLeft, top: stage.scrollTop };
  });
}

test("switching between two tabs by click and by key returns to the slide each was on", async () => {
  const reader = await openHost();
  const { page } = reader;
  await reader.show(1);
  await goTo(reader, 2);
  // Opening a second file starts it on its first slide.
  await reader.show(2);
  assert.equal(await shownSlide(page), 0);
  await goTo(reader, 1);

  const ways = [
    () => page.click('.tab[data-tab-key="1"] .tab-label'),
    () => page.keyboard.press("Control+Tab"),
    () => page.keyboard.press("Control+Shift+Tab"),
    () => page.keyboard.press("Control+PageDown"),
    () => page.keyboard.press("Control+1"),
    () => page.keyboard.press("Control+9"),
  ];
  const expected = { 1: 2, 2: 1 };
  for (const way of ways) {
    await page.evaluate(() => { window.__hostPosts.length = 0; });
    await way();
    const selected = await page.evaluate(() => window.__hostPosts.find((post) => post.type === "selectTab"));
    assert.ok(selected, "the reader asked the host for the other tab");
    await reader.show(selected.id);
    assert.equal(await shownSlide(page), expected[selected.id], `tab ${selected.id}`);
    assert.equal(await page.getAttribute(`.thumb[data-slide="${expected[selected.id]}"]`, "aria-current"), "true");
  }
  await reader.context.close();
});

test("a tab keeps the slide its show ended on", async () => {
  const reader = await openHost();
  const { page } = reader;
  await reader.show(1);
  await goTo(reader, 1);
  await page.keyboard.press("Shift+F5");
  await page.keyboard.press("ArrowRight");
  await waitForRendered(page, 2);
  await page.keyboard.press("Escape");
  await reader.show(2);
  await reader.show(1);
  assert.equal(await shownSlide(page), 2);
  await reader.context.close();
});

test("each tab keeps its own zoom and scroll position", async () => {
  const reader = await openHost({ width: 900, height: 600 });
  const { page } = reader;
  await reader.show(1);
  await goTo(reader, 1);
  for (let step = 0; step < 6; step += 1) await page.keyboard.press("Control+=");
  await page.evaluate(() => {
    const stage = document.getElementById("stage");
    stage.scrollLeft = 120;
    stage.scrollTop = 80;
  });
  const first = await view(page);
  assert.deepEqual([first.left, first.top], [120, 80], "the zoomed slide scrolls");

  await reader.show(2);
  assert.deepEqual(await view(page), { zoom: "Fit", left: 0, top: 0 }, "a new tab starts fitted");
  await page.keyboard.press("Control+-");
  const second = await view(page);

  await reader.show(1);
  assert.deepEqual(await view(page), first);
  await reader.show(2);
  assert.deepEqual(await view(page), second);

  // Passing through a tab before it has drawn anything does not lose its
  // scroll position (Ctrl+Tab held down does this).
  const message = (tab) => ({ type: "document", tab, generation: 50, fileName: `deck${tab}.pptx`,
    displayPath: `C:\\decks\\deck${tab}.pptx`, deckUrl: `https://app.leanslides.invalid/deck/${tab}/50/`,
    coreMs: 0, index: smoke.index });
  await page.evaluate((messages) => messages.forEach((value) => window.__deliver(value)),
    [message(1), message(2)]);
  await reader.show(1);
  assert.deepEqual(await view(page), first);
  await reader.context.close();
});

test("a tab keeps its place across a tab that cannot be shown, and across being unreadable itself", async () => {
  const reader = await openHost();
  const { page } = reader;
  await reader.show(1);
  await goTo(reader, 2);
  const unreadable = async (tab) => {
    await deliver(page, { type: "tabs", active: tab, tabs: TABS });
    await deliver(page, { type: "fallback", tab, generation: 99, fileName: "deck.ppt",
      displayPath: "C:\\decks\\deck.ppt", report: { kind: "legacy-ppt" } });
  };
  await unreadable(2);
  await reader.show(1);
  assert.equal(await shownSlide(page), 2, "after the other tab showed the fallback page");
  await unreadable(1);
  await reader.show(1);
  assert.equal(await shownSlide(page), 2, "after this tab's own file could not be read for a moment");
  await reader.context.close();
});

test("a file that lost slides while its tab was in the background opens on its new last slide", async () => {
  const reader = await openHost();
  const { page } = reader;
  await reader.show(1);
  await goTo(reader, 2);
  await reader.show(2);
  const shorter = { ...smoke, index: { ...smoke.index, slideCount: 2 }, slides: smoke.slides.slice(0, 2) };
  await reader.show(1, { deck: shorter });
  assert.equal(await shownSlide(page), 1);
  await reader.context.close();
});
