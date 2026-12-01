// Browser tests for where text sits in its box (assets/render.js), through
// the fake host.
//
//   node --test tests/reader/text-layout.test.mjs
//
// The corpus test compares text boxes that grow with their text with the
// heights PowerPoint gave them (tests/model/expectations.json). It is skipped
// when the corpus cache is empty, unless LEANSLIDES_REQUIRE_CORPUS=1, as in CI.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { launch, loadDeck, openReader, repository, showDeck, waitForRendered } from "./fake-host.mjs";

const EMU = 12700;
const corpusRoot = path.join(repository, "tests", "corpus", "cache");

let browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

// A deck of the given slide models, answered as leanslides-inspect output.
function modelDeck(models) {
  return {
    file: "models.pptx", ok: true, named: new Set(), media: new Map(),
    index: { ok: true, kind: "pptx", slideWidth: 12192000, slideHeight: 6858000, slideCount: models.length, features: [] },
    detailsText: JSON.stringify({
      slides: models.map((_, index) => ({ index, hidden: false, title: "", text: "", notes: "" })), features: [],
    }),
    slides: models.map((model) => ({ text: JSON.stringify(model), model })),
  };
}

function paragraph(text, spaceBefore, size = 20, spaceAfter = undefined) {
  return { align: "l", marL: 0, indent: 0, spaceBefore, spaceAfter, bullet: null,
    runs: [{ t: text, size, font: "Arial", color: "#000000" }], endSize: size };
}

function textShape(id, box, anchor, paragraphs) {
  return {
    kind: "shape", id, name: `Text ${id}`, ...box, geom: { preset: "rect" }, fill: { type: "none" }, line: null,
    text: { anchor, insets: [91440, 45720, 91440, 45720], wrap: true, vert: "horz", autofit: "none", paragraphs },
  };
}

// Runs in the page: the drawn paragraphs of slide `number`, in points from
// the slide's top left, by text body.
function drawnParagraphs(number) {
  const slide = document.querySelector(`[data-rendered-slide="${number}"]`);
  const frame = slide.getBoundingClientRect();
  const scale = frame.width / parseFloat(slide.style.width);
  return [...slide.querySelectorAll(".text-body, td")].map((body) => {
    const box = body.getBoundingClientRect();
    return {
      top: (box.top - frame.top) / scale, bottom: (box.bottom - frame.top) / scale,
      paragraphs: [...body.querySelectorAll("p")].map((p) => {
        const rect = p.getBoundingClientRect();
        const style = getComputedStyle(p);
        return { top: (rect.top - frame.top) / scale, bottom: (rect.bottom - frame.top) / scale,
          marginTop: parseFloat(style.marginTop), marginBottom: parseFloat(style.marginBottom) };
      }),
    };
  });
}

test("the first paragraph of a text body, in a shape or a table cell, has no space before it", async () => {
  const inch = 914400;
  const model = {
    index: 0, w: 12192000, h: 6858000, background: { type: "solid", color: "#ffffff" },
    shapes: [
      // Top: the first paragraph starts at the top inset. Only its space
      // before goes: it keeps its 6 points after, and the second and third
      // keep their 12 points before and 6 after.
      textShape(2, { x: inch, y: inch, w: 6 * inch, h: 3 * inch }, "t",
        [paragraph("First", { pct: 0.5 }, 20, { pt: 6 }), paragraph("Second", { pt: 12 }, 20, { pt: 6 }),
          paragraph("Third", { pt: 12 }, 20, { pt: 6 })]),
      // Centred: one paragraph sits in the middle of the box.
      textShape(3, { x: inch, y: 4.5 * inch, w: 6 * inch, h: 2 * inch }, "ctr", [paragraph("Middle", { pt: 24 })]),
      // A table cell's text body follows the same rule.
      {
        kind: "table", id: 4, name: "Table", x: 8 * inch, y: inch, w: 3 * inch, h: inch, cols: [3 * inch],
        rows: [{ h: inch, cells: [{ fill: { type: "none" }, borders: { l: null, r: null, t: null, b: null },
          margins: [91440, 45720, 91440, 45720], anchor: "t",
          text: { wrap: true, vert: "horz", autofit: "none", paragraphs: [paragraph("Cell", { pt: 12 })] } }] }],
      },
    ],
  };
  const reader = await openReader(browser);
  try {
    await showDeck(reader, modelDeck([model]));
    const [top, middle, cell] = await reader.page.evaluate(drawnParagraphs, 0);
    const near = (actual, wanted, what) => assert.ok(Math.abs(actual - wanted) < 0.05, `${what}: ${actual} instead of ${wanted}`);

    near(top.paragraphs[0].top, 72 + 3.6, "the first paragraph's top");
    near(top.paragraphs[0].marginTop, 0, "the first paragraph's space before");
    near(top.paragraphs[0].marginBottom, 6, "the first paragraph's space after");
    near(top.paragraphs[1].top, top.paragraphs[0].bottom + 6 + 12, "the second paragraph's top");
    near(top.paragraphs[2].top, top.paragraphs[1].bottom + 6 + 12, "the third paragraph's top");

    const centre = (middle.top + middle.bottom) / 2;
    near((middle.paragraphs[0].top + middle.paragraphs[0].bottom) / 2, centre, "the centred paragraph's middle");

    near(cell.paragraphs[0].top, cell.top + 3.6, "the cell's first paragraph's top");
  } finally {
    await reader.context.close();
  }
});

// Text boxes that grow with their text (spAutoFit), each one line with
// space before its first paragraph. PowerPoint's height is the text's
// height plus the insets, so it says whether that space is drawn: 10.45 to
// 16.7 points here.
const GROWING_BOXES = [
  ["poi/at.ecodesign.www_downloads_Vertiefungsvortrag_elektronik.pptx", 3, 40962],
  ["poi/at.ecodesign.www_downloads_Vertiefungsvortrag_elektronik.pptx", 17, 55303],
  ["poi/at.ecodesign.www_downloads_Vertiefungsvortrag_elektronik.pptx", 19, 57347],
  ["poi/at.ecodesign.www_downloads_Vertiefungsvortrag_elektronik.pptx", 21, 1030],
  ["poi/at.ecodesign.www_downloads_Vertiefungsvortrag_elektronik.pptx", 22, 59394],
  ["poi/at.ecodesign.www_downloads_Vertiefungsvortrag_elektronik.pptx", 25, 2053],
  ["poi/45541_Footer.pptx", 3, 669703],
  ["poi/aascu.org_workarea_downloadasset.aspx_id=5864.pptx", 11, 56324],
  ["poi/aascu.org_workarea_downloadasset.aspx_id=5864.pptx", 18, 28681],
  ["poi/ArtisticEffectSample.pptx", 2, 3],
  ["poi/bug65228.pptx", 1, 1240],
];

test("text boxes that grow with their text are as tall as PowerPoint made them", async (t) => {
  const missing = [...new Set(GROWING_BOXES.map(([name]) => name))].filter((name) => !existsSync(path.join(corpusRoot, name)));
  if (missing.length) {
    if (process.env.LEANSLIDES_REQUIRE_CORPUS === "1") assert.fail(`the corpus cache lacks ${missing.join(", ")}`);
    t.skip("the corpus cache is empty");
    return;
  }
  const expectations = JSON.parse(readFileSync(path.join(repository, "tests", "model", "expectations.json"), "utf8")).decks;
  const reader = await openReader(browser);
  const problems = [];
  try {
    let tab = 0;
    for (const name of [...new Set(GROWING_BOXES.map(([deckName]) => deckName))]) {
      const deck = loadDeck(path.join(corpusRoot, name));
      tab += 1;
      await showDeck(reader, deck, { tab, generation: 1 });
      let current = 0;
      for (const [, slide, id] of GROWING_BOXES.filter(([deckName]) => deckName === name)) {
        while (current < slide - 1) {
          await reader.page.evaluate(() => { window.__hostPosts.length = 0; });
          await reader.page.keyboard.press("ArrowRight");
          current += 1;
          await waitForRendered(reader.page, current);
        }
        const shape = deck.slides[slide - 1].model.shapes.find((item) => item.id === id && !item.layer);
        const powerpoint = expectations[name].slides.find((item) => item.index === slide).shapes.find((item) => item.id === id);
        const [, insetTop, , insetBottom] = shape.text.insets.map((value) => value / EMU);
        // Where the first paragraph starts in the box, where the text ends
        // (its last paragraph and that one's space after), and the box.
        const { firstTop, height, box } = await reader.page.evaluate(({ number, x, y }) => {
          const slideNode = document.querySelector(`[data-rendered-slide="${number}"]`);
          const frame = slideNode.getBoundingClientRect();
          const scale = frame.width / parseFloat(slideNode.style.width);
          const body = [...slideNode.querySelectorAll(":scope > .text-body")]
            .find((node) => Math.abs(parseFloat(node.style.left) - x) < 0.01 && Math.abs(parseFloat(node.style.top) - y) < 0.01);
          const top = body.getBoundingClientRect().top;
          const last = body.lastElementChild;
          return {
            firstTop: (body.firstElementChild.getBoundingClientRect().top - top) / scale,
            height: (last.getBoundingClientRect().bottom - top) / scale + parseFloat(getComputedStyle(last).marginBottom),
            box: body.getBoundingClientRect().height / scale,
          };
        }, { number: slide - 1, x: shape.x / EMU, y: shape.y / EMU });
        const drawn = height + insetBottom;
        t.diagnostic(`${name} slide ${slide} shape ${id}: first line at ${firstTop.toFixed(2)} pt, ` +
          `${drawn.toFixed(2)} pt tall, PowerPoint ${powerpoint.box[3]} pt`);
        // Anchored at the top, the first line starts at the top inset;
        // centred, the text is as far from the top inset as from the bottom.
        const above = firstTop - insetTop;
        const below = box - insetBottom - height;
        if (shape.text.anchor === "t" ? Math.abs(above) > 0.05 : Math.abs(above - below) > 0.1) {
          problems.push(`${name} slide ${slide} shape ${id}: ${above.toFixed(2)} pt between the top inset and the first line, ` +
            `${below.toFixed(2)} pt between the text and the bottom inset (anchor ${shape.text.anchor})`);
        }
        // The heights also hold the line height, which differs from
        // PowerPoint's by font: over these boxes by at most 0.41 pt with the
        // fonts of Linux and 0.59 pt on the Windows CI runner. There the
        // bold Verdana line of aascu slide 18 sits in a paragraph whose own
        // font is Calibri, and a CSS line box that holds two fonts whose
        // baselines sit differently is 1 pt taller than its line-height. The
        // space before that this test is about is 10.45 to 16.7 pt.
        if (Math.abs(drawn - powerpoint.box[3]) > 1) {
          problems.push(`${name} slide ${slide} shape ${id}: ${drawn.toFixed(2)} pt tall, PowerPoint ${powerpoint.box[3]} pt`);
        }
      }
    }
    assert.deepEqual(problems, []);
  } finally {
    await reader.context.close();
  }
});
