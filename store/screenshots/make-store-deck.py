"""Writes harbour-coffee-2027.pptx, the deck shown in the Microsoft Store screenshots.
The cafe, its numbers and the picture are made up here; no outside file is used.

Run with `python -I store/screenshots/make-store-deck.py` (python-pptx 1.0.2,
Pillow). The deck is written next to this script."""

import io
import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.util import Inches, Pt

HERE = Path(__file__).resolve().parent
NAVY, TEAL, CORAL, GOLD, PAPER, WHITE, GREY = (
    RGBColor.from_string(c) for c in ("14304A", "1F8A8C", "F0704A", "F5B841", "FBF7F0", "FFFFFF", "5D6B78"))

deck = Presentation()
deck.slide_width, deck.slide_height = Inches(13.333), Inches(7.5)
blank = deck.slide_layouts[6]


def slide(color, note):
    s = deck.slides.add_slide(blank)
    s.background.fill.solid()
    s.background.fill.fore_color.rgb = color
    s.notes_slide.notes_text_frame.text = note
    return s


def text(s, x, y, w, h, words, size, color=NAVY, bold=False, align=PP_ALIGN.LEFT):
    frame = s.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h)).text_frame
    frame.word_wrap = True
    for i, line in enumerate(words.split("\n")):
        p = frame.paragraphs[0] if i == 0 else frame.add_paragraph()
        p.alignment = align
        run = p.add_run()
        run.text = line
        run.font.size, run.font.bold, run.font.name = Pt(size), bold, "Segoe UI"
        run.font.color.rgb = color


def box(s, kind, x, y, w, h, color, words="", size=18, ink=WHITE):
    b = s.shapes.add_shape(kind, Inches(x), Inches(y), Inches(w), Inches(h))
    b.fill.solid()
    b.fill.fore_color.rgb = color
    b.line.fill.background()
    if words:
        b.text_frame.text = words
        b.text_frame.vertical_anchor = MSO_ANCHOR.MIDDLE
        for p in b.text_frame.paragraphs:
            p.alignment = PP_ALIGN.CENTER
            for r in p.runs:
                r.font.size, r.font.bold, r.font.name, r.font.color.rgb = Pt(size), True, "Segoe UI", ink
    return b


def harbour():
    """A sunrise over a harbour, drawn as gradients and curves."""
    w, h = 1920, 1080
    im = Image.new("RGB", (w, h))
    d = ImageDraw.Draw(im)
    stops = [(0, (26, 42, 84)), (300, (120, 78, 122)), (520, (240, 128, 92)), (745, (252, 204, 130))]
    for y in range(h):
        for (a, ca), (b, cb) in zip(stops, stops[1:]):
            if a <= y <= b:
                t = (y - a) / (b - a)
                d.line((0, y, w, y), fill=tuple(round(m + (n - m) * t) for m, n in zip(ca, cb)))
    glow = Image.new("RGB", (w, h))
    ImageDraw.Draw(glow).ellipse((1130, 420, 1510, 800), fill=(150, 100, 40))
    im = Image.fromarray(__import__("numpy").clip(
        __import__("numpy").asarray(im).astype(int) + __import__("numpy").asarray(glow.filter(ImageFilter.GaussianBlur(70))), 0, 255).astype("uint8"))
    d = ImageDraw.Draw(im)
    d.ellipse((1240, 530, 1400, 690), fill=(255, 238, 190))
    for base, amp, step, color in ((640, 60, 260, (112, 74, 112)), (690, 45, 190, (70, 58, 100))):
        d.polygon([(0, 742)] + [(x, base + amp * math.sin(x / step) + amp * .5 * math.sin(x / 71)) for x in range(0, w + 8, 8)] + [(w, 742)], fill=color)
    for y in range(740, h):
        t = (y - 740) / 340
        d.line((0, y, w, y), fill=tuple(round(m + (n - m) * t) for m, n in zip((196, 118, 104), (22, 40, 76))))
    for i in range(34):
        y = 750 + i * 9
        half = 26 + 5 * i * abs(math.sin(i * 1.7))
        d.line((1320 - half, y, 1320 + half, y), fill=(255, 216, 158), width=3)
    for x, y, k in ((1540, 850, 1.3), (1010, 800, .8)):
        d.polygon([(x - 90 * k, y), (x + 90 * k, y), (x + 60 * k, y + 32 * k), (x - 64 * k, y + 32 * k)], fill=(24, 30, 54))
        d.polygon([(x, y - 8), (x, y - 190 * k), (x + 78 * k, y - 8)], fill=(250, 240, 226))
        d.polygon([(x - 8, y - 8), (x - 8, y - 160 * k), (x - 62 * k, y - 8)], fill=(236, 212, 190))
    out = io.BytesIO()
    im.save(out, "JPEG", quality=90)
    out.seek(0)
    return out


# 1. Title
s = slide(NAVY, "Welcome. Ten minutes on the year behind us, ten on the plan.")
s.shapes.add_picture(harbour(), 0, 0, deck.slide_width, deck.slide_height)
text(s, .8, 1.0, 8.5, 1.4, "Harbour Coffee", 66, WHITE, True)
text(s, .85, 2.3, 8, .8, "Our plan for 2027", 30, WHITE)

# 2. Growth
s = slide(PAPER, "Point at August first. The harbour festival brought in most of that week's visitors.")
text(s, .8, .5, 12, 1, "Every season beat the last one", 40, NAVY, True)
text(s, .85, 1.35, 11, .6, "Cups sold per season, in thousands", 20, GREY)
for i, (name, n, color) in enumerate((("Winter", 18, TEAL), ("Spring", 24, TEAL), ("Summer", 37, TEAL), ("Autumn", 46, CORAL))):
    x, tall = 1.2 + i * 2.05, n * .085
    box(s, MSO_SHAPE.RECTANGLE, x, 6.3 - tall, 1.4, tall, color)
    text(s, x - .3, 6.3 - tall - .62, 2.0, .6, f"{n}k", 24, NAVY, True, PP_ALIGN.CENTER)
    text(s, x - .3, 6.4, 2.0, .5, name, 18, GREY, False, PP_ALIGN.CENTER)
box(s, MSO_SHAPE.ROUNDED_RECTANGLE, 9.7, 2.6, 2.9, 3.4, NAVY)
text(s, 9.7, 2.95, 2.9, 1.2, "2.5x", 60, GOLD, True, PP_ALIGN.CENTER)
text(s, 9.9, 4.35, 2.5, 1.3, "as many cups\nin autumn\nas in winter", 18, WHITE, False, PP_ALIGN.CENTER)

# 3. Goals
s = slide(PAPER, "The second cafe opens in May. Ask Lena about the lease if anyone wants the details.\nTraining starts in April, one month before the doors open.\nThe cup loan is free. People leave a small deposit.")
text(s, .8, .5, 12, 1, "Three goals for 2027", 40, NAVY, True)
for i, (big, title, body, color) in enumerate((
        ("1", "Open a second cafe", "By the ferry terminal,\nopen from 6 in the morning", TEAL),
        ("40", "Hours of training", "For every new barista\nin the first two months", CORAL),
        ("0", "Paper cups", "Bring your own cup, or\nborrow one of ours", NAVY))):
    x = .85 + i * 4.0
    box(s, MSO_SHAPE.ROUNDED_RECTANGLE, x, 1.9, 3.65, 4.6, color)
    text(s, x, 2.15, 3.65, 1.7, big, 80, WHITE, True, PP_ALIGN.CENTER)
    text(s, x, 4.0, 3.65, .7, title, 24, WHITE, True, PP_ALIGN.CENTER)
    text(s, x + .1, 4.75, 3.45, 1.3, body, 18, WHITE, False, PP_ALIGN.CENTER)

# 4. Timeline
s = slide(NAVY, "The dates before May are fixed. Autumn can move by a week or two.")
text(s, .8, .5, 12, 1, "How we get there", 40, WHITE, True)
for i, (when, what, color) in enumerate((("January", "Sign the lease", TEAL), ("March", "Build the bar", CORAL),
                                          ("May", "Open the doors", GOLD), ("October", "Coffee festival", TEAL))):
    x = .75 + i * 3.0
    box(s, MSO_SHAPE.PENTAGON if i == 0 else MSO_SHAPE.CHEVRON, x, 2.9, 3.1, 1.3, color, when, 24, NAVY if color == GOLD else WHITE)
    text(s, x, 4.4, 2.8, .8, what, 22, WHITE, False, PP_ALIGN.CENTER)

# 5. Budget
s = slide(PAPER, "The loan covers the machine. Everything else comes from this year's profit.")
text(s, .8, .5, 12, 1, "What it costs", 40, NAVY, True)
rows = (("Item", "When", "Cost"), ("Espresso machine", "February", "$14,500"), ("Bar and furniture", "March", "$22,800"),
        ("Training", "April", "$6,400"), ("Opening week", "May", "$3,100"), ("Total", "", "$46,800"))
table = s.shapes.add_table(len(rows), 3, Inches(.9), Inches(1.8), Inches(11.5), Inches(4.5)).table
for r, row in enumerate(rows):
    for c, value in enumerate(row):
        cell = table.cell(r, c)
        cell.fill.solid()
        cell.fill.fore_color.rgb = NAVY if r == 0 else (RGBColor(0xE6, 0xEF, 0xEE) if r % 2 else WHITE)
        cell.vertical_anchor = MSO_ANCHOR.MIDDLE
        p = cell.text_frame.paragraphs[0]
        p.alignment = PP_ALIGN.RIGHT if c == 2 else PP_ALIGN.LEFT
        run = p.add_run()
        run.text = value
        run.font.size, run.font.bold, run.font.name = Pt(22), r in (0, len(rows) - 1), "Segoe UI"
        run.font.color.rgb = WHITE if r == 0 else NAVY

# 6. Closing
s = slide(CORAL, "Leave five minutes for questions.")
text(s, 0, 2.5, 13.333, 1.5, "Coffee is on us.", 60, WHITE, True, PP_ALIGN.CENTER)
text(s, 0, 3.8, 13.333, 1, "Questions?", 30, WHITE, False, PP_ALIGN.CENTER)

deck.core_properties.title = "Harbour Coffee: our plan for 2027"
deck.core_properties.author = "LeanSlides"
deck.save(HERE / "harbour-coffee-2027.pptx")
