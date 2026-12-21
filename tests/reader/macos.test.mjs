// Browser tests for the reader as the macOS host drives it: platform
// "macos", system window tabs (tabs: false), Command in place of Ctrl,
// Command+Return to present, and the editor hand-off to PowerPoint or
// Keynote, or a message when neither is installed.
//
//   node --test tests/reader/macos.test.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { after, before, test } from "node:test";
import { deliver, launch, loadDeck, openReader, ORIGIN, repository, showDeck, waitForRendered } from "./fake-host.mjs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const strings = require("../../assets/i18n.js");
const SMOKE = path.join(repository, "tests", "hosts", "fixtures", "smoke.pptx");
const MAC = { type: "host", platform: "macos", version: "0.1.0", tabs: false };

let browser;
let smoke;
before(async () => {
  browser = await launch();
  smoke = loadDeck(SMOKE);
});
after(async () => {
  await browser?.close();
});

async function posts(page, type) {
  return page.evaluate((wanted) => window.__hostPosts.filter((post) => post.type === wanted), type);
}

async function clearPosts(page) {
  await page.evaluate(() => { window.__hostPosts.length = 0; });
}

async function finish(reader) {
  assert.deepEqual(await reader.page.evaluate(() => window.__cspViolations), [], "no Content Security Policy reports");
  assert.deepEqual(reader.state.offOrigin, [], "no request leaves the app origin");
  await reader.context.close();
}

test("on macOS Command takes Ctrl's place, and Command+Return presents", async () => {
  const reader = await openReader(browser);
  const { page } = reader;
  await deliver(page, { ...MAC, editor: { kind: "keynote", label: "Open in Keynote" } });
  await showDeck(reader, smoke);
  assert.equal(await page.textContent("#editorButton"), "Open in Keynote");

  await clearPosts(page);
  await page.keyboard.press("Control+Shift+E");
  assert.deepEqual(await posts(page, "openInEditor"), [], "Ctrl is not the shortcut key on macOS");
  await page.keyboard.press("Meta+Shift+E");
  assert.deepEqual(await posts(page, "openInEditor"), [{ type: "openInEditor", tab: 1 }]);

  await page.keyboard.press("Meta+f");
  assert.equal(await page.evaluate(() => document.activeElement.id), "findInput");
  await page.keyboard.press("Escape");
  await page.locator("#stage").focus();

  await clearPosts(page);
  await page.keyboard.press("Meta+Enter");
  assert.deepEqual(await posts(page, "present"), [{ type: "present", on: true }]);
  assert.equal(await page.getAttribute("html", "data-presenting"), "");
  await page.keyboard.press("Escape");
  assert.deepEqual(await posts(page, "present"), [{ type: "present", on: true }, { type: "present", on: false }]);
  assert.equal(await page.getAttribute("html", "data-presenting"), null);

  // F5 still presents, for a keyboard that has it.
  await clearPosts(page);
  await page.keyboard.press("F5");
  assert.deepEqual(await posts(page, "present"), [{ type: "present", on: true }]);
  await page.keyboard.press("Escape");
  await finish(reader);
});

test("the macOS shortcut list shows Command, Command+Return and the system tab keys", async () => {
  const reader = await openReader(browser);
  const { page } = reader;
  await deliver(page, { ...MAC, editor: { kind: "powerpoint", label: "Open in PowerPoint" } });
  await showDeck(reader, smoke);
  await page.keyboard.press("Meta+/");
  await page.waitForSelector("#settingsPanel:not([hidden])");
  const keys = await page.$$eval("#shortcutList kbd", (nodes) => nodes.map((node) => node.textContent));
  for (const wanted of ["Cmd+O", "Cmd+F", "Cmd+Return", "F5", "Esc", "Cmd+Shift+N", "Cmd+Shift+C", "Cmd+Shift+E",
    "Cmd++", "Cmd+-", "Cmd+0", "Cmd+/", "Control+Tab", "Control+Shift+Tab", "Cmd+W", "Home", "End"]) {
    assert.ok(keys.includes(wanted), `the shortcut list shows ${wanted}`);
  }
  assert.deepEqual(keys.filter((key) => /Ctrl/.test(key)), [], "no Ctrl shortcut on macOS");
  assert.ok(!keys.includes("Cmd+Tab"), "the reader's own tab keys are not listed with system tabs");
  await page.keyboard.press("Escape");
  await finish(reader);
});

test("the macOS editor button says so when neither PowerPoint nor Keynote is installed", async () => {
  for (const language of ["en", "zh-CN", "ja", "ru"]) {
    const reader = await openReader(browser);
    const { page } = reader;
    await deliver(page, { ...MAC, language, editor: { kind: "none", label: "" } });
    await showDeck(reader, smoke);
    const table = strings.tables[language];
    assert.equal(await page.textContent("#editorButton"), table["editor.none"], `${language} button`);
    await clearPosts(page);
    await page.click("#editorButton");
    await page.waitForSelector("#statusToast:not([hidden])");
    assert.equal(await page.textContent("#statusToast"), table["editor.missing"], `${language} message`);
    assert.deepEqual(await posts(page, "openInEditor"), [], "nothing is handed to the host");
    await finish(reader);
  }
});

test("Command+Shift+C copies the slide's text on macOS", async () => {
  const reader = await openReader(browser);
  const { page, context } = reader;
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: ORIGIN });
  await deliver(page, { ...MAC, editor: { kind: "keynote", label: "Open in Keynote" } });
  await showDeck(reader, smoke);
  await page.keyboard.press("ArrowRight");
  await waitForRendered(page, 1);
  await page.keyboard.press("Meta+Shift+N");
  await page.waitForFunction(() => /plain PNG/.test(document.querySelector("#notesText").textContent));
  await page.locator("#stage").focus();
  await page.keyboard.press("Meta+Shift+C");
  await page.waitForSelector("#statusToast:not([hidden])");
  const copied = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n");
  assert.equal(copied, JSON.parse(smoke.detailsText).slides[1].text);
  await finish(reader);
});

test("the macOS language setting follows macOS, in every language", async () => {
  for (const language of ["en", "zh-CN", "ja", "ru"]) {
    const reader = await openReader(browser);
    const { page } = reader;
    await deliver(page, { ...MAC, language, editor: { kind: "keynote", label: "Open in Keynote" } });
    await showDeck(reader, smoke);
    await page.keyboard.press("Meta+/");
    await page.waitForSelector("#settingsPanel:not([hidden])");
    const auto = await page.evaluate(() =>
      document.querySelector('#settingsPanel input[name="settings-language"][value="auto"]').closest("label").textContent.trim());
    assert.equal(auto, strings.tables[language]["language.autoMac"], `${language} names macOS`);
    assert.ok(!/Windows/.test(auto), `${language} does not name Windows`);
    await page.keyboard.press("Escape");
    await finish(reader);
  }
});
