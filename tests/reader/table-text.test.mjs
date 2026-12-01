// Browser tests for text in table cells (assets/render.js), through the fake
// host: vertical text and the table style's text colour.
//
//   node --test tests/reader/table-text.test.mjs
//
// The corpus test draws poi/table_test2.pptx. It is skipped when the corpus
// cache is empty, unless LEANSLIDES_REQUIRE_CORPUS=1, as in CI.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { launch, loadDeck, openReader, repository, showDeck } from "./fake-host.mjs";

const EMU = 12700;
const corpusRoot = path.join(repository, "tests", "corpus", "cache");

let browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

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

// A cell whose text is `lines`, one line break between each.
function cell(lines, vert) {
  const runs = [];
  lines.forEach((line, index) => {
    if (index) runs.push({ br: true, size: 18 });
    runs.push({ t: line, size: 18, font: "Arial", color: "#000000" });
  });
  return {
    fill: { type: "none" }, borders: { l: null, r: null, t: null, b: null }, margins: [91440, 45720, 91440, 45720],
    anchor: "t", text: { wrap: true, vert, autofit: "none",
      paragraphs: [{ align: "l", marL: 0, indent: 0, bullet: null, runs, endSize: 18 }] },
  };
}

// Runs in the page: each drawn row's height and each cell body's writing
// mode and transform, in points.
function drawnTable(number) {
  const slide = document.querySelector(`[data-rendered-slide="${number}"]`);
  const scale = slide.getBoundingClientRect().width / parseFloat(slide.style.width);
  return [...slide.querySelectorAll(".slide-table tr")].map((row) => ({
    h: row.getBoundingClientRect().height / scale,
    cells: [...row.querySelectorAll("td")].map((td) => {
      const body = td.querySelector(".cell-body");
      const style = body ? getComputedStyle(body) : null;
      return { text: td.innerText, mode: style?.writingMode, transform: style?.transform,
        color: getComputedStyle(td.querySelector(".cell-body span:not(.bullet)") || td).color };
    }),
  }));
}

test("vertical text in a table cell runs down the cell and the row keeps its height", async () => {
  const inch = 914400;
  const rowHeight = inch / 2;
  const model = {
    index: 0, w: 12192000, h: 6858000, background: { type: "solid", color: "#ffffff" },
    shapes: [{
      kind: "table", id: 2, name: "Table", x: inch, y: inch, w: 6 * inch, h: rowHeight, cols: [2 * inch, 2 * inch, 2 * inch],
      rows: [{ h: rowHeight, cells: [
        cell(["H", "e", "a", "d"], "vert270"),
        cell(["Text that is longer than the cell is tall, so it takes several lines across the cell"], "vert"),
        cell(["Across"], "horz"),
      ] }],
    }],
  };
  const reader = await openReader(browser);
  try {
    await showDeck(reader, modelDeck([model]));
    const [row] = await reader.page.evaluate(drawnTable, 0);
    assert.ok(Math.abs(row.h - rowHeight / EMU) < 0.5, `the row is ${row.h} pt tall, not ${rowHeight / EMU}`);
    assert.deepEqual(row.cells.map((item) => item.mode), ["vertical-rl", "vertical-rl", "horizontal-tb"]);
    assert.equal(row.cells[0].transform, "matrix(-1, 0, 0, -1, 0, 0)", "vert270 turns the vertical text half a turn");
    assert.equal(row.cells[1].transform, "none");
    assert.match(row.cells[0].text.replace(/\s/g, ""), /Head/);
  } finally {
    await reader.context.close();
  }
});

test("poi/table_test2.pptx draws its vertical cells down and its header text in the style's colour", async (t) => {
  const file = path.join(corpusRoot, "poi", "table_test2.pptx");
  if (!existsSync(file)) {
    if (process.env.LEANSLIDES_REQUIRE_CORPUS === "1") assert.fail("the corpus cache lacks poi/table_test2.pptx");
    t.skip("the corpus cache is empty");
    return;
  }
  const deck = loadDeck(file);
  const powerpoint = JSON.parse(readFileSync(path.join(repository, "tests", "model", "expectations.json"), "utf8"))
    .decks["poi/table_test2.pptx"].slides[0].shapes.find((shape) => shape.type === 19);
  const reader = await openReader(browser);
  try {
    await showDeck(reader, deck);
    const rows = await reader.page.evaluate(drawnTable, 0);
    const vertical = rows.flatMap((row) => row.cells).filter((item) => item.mode === "vertical-rl");
    assert.equal(vertical.length, 3, "Header3, eirmod and the long cell run down");
    // The header row: Medium Style 2 gives its text lt1 (white).
    const header = rows[0].cells.filter((item) => item.text.replace(/[\s\u200b]/g, ""));
    assert.equal(header.length, 3);
    for (const item of header) assert.equal(item.color, "rgb(255, 255, 255)", `header "${item.text.trim()}"`);
    // PowerPoint drew this table 253.13 points tall. With the vertical cells
    // drawn across, the reader drew it 395.7 points tall (the Header3 row
    // alone 173.8); drawn down, 258.2 here.
    const height = rows.reduce((sum, row) => sum + row.h, 0);
    assert.ok(Math.abs(height - powerpoint.box[3]) < 12, `the table is ${height.toFixed(1)} pt tall, PowerPoint ${powerpoint.box[3]} pt`);
  } finally {
    await reader.context.close();
  }
});
