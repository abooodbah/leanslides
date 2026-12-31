// Captures the Microsoft Store screenshots (1920x1080) from the real app,
// showing harbour-coffee-2027.pptx (made by make-store-deck.py). The window
// shots are 1280x720 at 150%, as on a laptop, so the text can be read in the
// Store's small previews:
//   01-slides.png   slide 2 with the thumbnails
//   02-present.png  slide 1 in the slide show
//   03-notes.png    slide 3 with the speaker notes open
//   04-find.png     a search across the slides
//   05-dark.png     slide 4 in the dark theme
//
//   node store/screenshots/capture-store.mjs path\to\LeanSlides.exe [deck.pptx]
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const exe = resolve(process.argv[2] || join(root, "build", "Release", "LeanSlides.exe"));
const deck = resolve(process.argv[3] || join(here, "harbour-coffee-2027.pptx"));
const port = 9362;

const app = spawn(exe, ["--", deck], {
  // A data folder of its own, so the deck opens on slide 1 whatever was read before.
  env: { ...process.env, LEANSLIDES_TEST_DATA_DIR: mkdtempSync(join(tmpdir(), "leanslides-")), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
  stdio: "ignore",
});
try {
  let browser;
  for (let attempt = 0; attempt < 60 && !browser; attempt += 1) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  if (!browser) throw new Error("LeanSlides did not open its DevTools port");
  const page = browser.contexts()[0].pages()[0];
  const session = await page.context().newCDPSession(page);
  const size = (width, height, deviceScaleFactor) =>
    session.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor, mobile: false, screenWidth: width, screenHeight: height });
  const slide = (n) => page.locator(`#stage [data-rendered-slide="${n}"]`).waitFor({ timeout: 20000 });
  const shot = async (name) => {
    await page.waitForTimeout(1500);
    // Asked directly: Playwright would save the shot without the 150%.
    const { data } = await session.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(here, name), Buffer.from(data, "base64"));
    console.log(`wrote ${name}`);
  };
  await size(1280, 720, 1.5);
  await slide(0);
  await page.keyboard.press("PageDown");
  await slide(1);
  await shot("01-slides.png");

  await page.keyboard.press("PageDown");
  await slide(2);
  await page.keyboard.press("Control+Shift+N");
  await shot("03-notes.png");
  await page.keyboard.press("Control+Shift+N");

  await page.keyboard.press("PageDown");
  await slide(3);
  await session.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await shot("05-dark.png");
  await session.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });

  await page.keyboard.press("Home");
  await slide(0);
  await page.keyboard.press("F5");
  await page.locator("html[data-presenting]").waitFor({ timeout: 10000 });
  // The host makes the window fill the screen for the show, and the resize
  // drops the override on a screen smaller than 1920x1080, such as the CI
  // runner's. Set it again so the capture keeps the Store size.
  await size(1920, 1080, 1);
  await shot("02-present.png");
  await page.keyboard.press("Escape");

  // Last, because the search box keeps the keyboard.
  await page.waitForTimeout(800);
  await size(1280, 720, 1.5);
  await page.keyboard.press("Control+F");
  await page.keyboard.type("training");
  await page.keyboard.press("Enter");
  await shot("04-find.png");
} finally {
  await closeApp(app);
}
process.exit(0);

// taskkill without /F asks the window to close, as its close button does, so
// WebView2 shuts its own processes down. A forced kill leaves them running on
// the profile folder, and the next start cannot use it.
async function closeApp(child) {
  if (child.exitCode !== null) return;
  const exited = new Promise((done) => child.once("exit", () => done(true)));
  spawn("taskkill", ["/PID", String(child.pid)], { stdio: "ignore" });
  if (!(await Promise.race([exited, new Promise((done) => setTimeout(() => done(false), 10000))]))) child.kill();
}
