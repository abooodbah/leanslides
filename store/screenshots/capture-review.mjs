// Captures what a review of a change looks at, in light and in dark, from the
// real app: the end of the settings panel, and the demo deck opened again
// after it was left on slide 4.
//
//   node store/screenshots/capture-review.mjs path\to\LeanSlides.exe out-folder
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";

const exe = resolve(process.argv[2]);
const out = resolve(process.argv[3]);
const deck = resolve("docs", "images", "screenshot-source", "community-garden-plan.pptx");
const port = 9362;
const data = mkdtempSync(join(tmpdir(), "leanslides-"));
mkdirSync(out, { recursive: true });

for (const theme of ["light", "dark"]) {
  await withApp(async (page) => {
    await page.locator("#settingsButton").click();
    await page.locator(`input[name=settings-theme][value=${theme}]`).check();
    await page.locator("#settingsPanel").evaluate((panel) => {
      const places = panel.querySelector("[data-i18n='places.label']");
      if (places) places.scrollIntoView();
    });
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(out, `${theme}-settings.png`) });
    await page.keyboard.press("Escape");
    await page.keyboard.press("End");
    await page.locator('#stage [data-rendered-slide="4"]').waitFor({ timeout: 20000 });
    await page.keyboard.press("PageUp");
    await page.locator('#stage [data-rendered-slide="3"]').waitFor({ timeout: 20000 });
    await page.waitForTimeout(1500);
  });
  await withApp(async (page) => {
    await page.locator("#stage [data-rendered-slide]").waitFor({ timeout: 20000 });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: join(out, `${theme}-reopened.png`) });
  });
}
process.exit(0);

async function withApp(run) {
  const app = spawn(exe, ["--", deck], {
    env: { ...process.env, LEANSLIDES_TEST_DATA_DIR: data, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
    stdio: "ignore",
  });
  try {
    let browser;
    for (let attempt = 0; attempt < 60 && !browser; attempt += 1) {
      try {
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      } catch {
        await new Promise((done) => setTimeout(done, 250));
      }
    }
    if (!browser) throw new Error("LeanSlides did not open its DevTools port");
    const page = browser.contexts()[0].pages()[0];
    const session = await page.context().newCDPSession(page);
    await session.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await page.locator("#stage [data-rendered-slide]").waitFor({ timeout: 20000 });
    await run(page);
  } finally {
    // Asked to close, as its close button does; see capture-store.mjs.
    const exited = new Promise((done) => app.once("exit", () => done(true)));
    if (app.exitCode === null) {
      spawn("taskkill", ["/PID", String(app.pid)], { stdio: "ignore" });
      if (!(await Promise.race([exited, new Promise((done) => setTimeout(() => done(false), 10000))]))) app.kill();
    }
    await new Promise((done) => setTimeout(done, 4000));
  }
}
