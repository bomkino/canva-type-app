"""Offline checks with synthetic pages and glyphs only."""

import tempfile
import unittest
from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.ttLib import TTFont
from pypdf import PdfReader
from reportlab.pdfgen.canvas import Canvas

from oldstyle import DIGITS, make
from proof import proof


class LocalTools(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name)
        self.out = self.path / "proof"

    def pdf(self, name, pages):
        path = self.path / name
        canvas = Canvas(str(path), pagesize=(320, 180))
        for text in pages:
            canvas.drawString(32, 80, text)
            canvas.showPage()
        canvas.save()
        return path

    def test_changed_pages_keep_text_and_order(self):
        old = self.pdf("before.pdf", ["One", "Two"])
        new = self.pdf("new.pdf", ["One", "Second", "Third"])
        result = proof(new, old, self.out, columns=1)
        self.assertEqual(result["changed"], [2])
        self.assertEqual(result["added"], [3])
        self.assertEqual(result["exported"], [2, 3])
        pages = PdfReader(self.out / "changed.pdf").pages
        self.assertEqual([p.extract_text().strip() for p in pages], ["Second", "Third"])
        self.assertEqual(len(PdfReader(self.out / "compare.pdf").pages), 2)
        self.assertEqual(len(PdfReader(self.out / "contact.pdf").pages), 3)
        with self.assertRaises(ValueError):
            proof(new, old, self.out)

    def test_removed_pages_only(self):
        new = self.pdf("new.pdf", ["One"])
        old = self.pdf("before.pdf", ["One", "Two", "Three"])
        self.assertEqual(proof(new, old, self.out)["removed"], [2, 3])
        self.assertFalse((self.out / "changed.pdf").exists())
        self.assertEqual(len(PdfReader(self.out / "compare.pdf").pages), 2)

    def test_contact_only_and_no_difference(self):
        new = self.pdf("new.pdf", ["One", "Two", ""])
        with self.assertRaises(ValueError):
            proof(new, None, self.out, dpi=500)
        self.assertEqual(proof(new, None, self.out)["pages"], 3)
        self.assertFalse((self.out / "compare.pdf").exists())
        result = proof(new, new, self.path / "same")
        self.assertFalse(result["exported"])
        self.assertFalse((self.path / "same" / "changed.pdf").exists())

    def test_digit_substitution_and_names(self):
        file = self.path / "input.ttf"
        builder = FontBuilder(1000, isTTF=True)
        cmap = {c: "digit" + str(c) for c in DIGITS}
        names = [".notdef", *cmap.values(), *(n + ".os" for n in cmap.values())]
        builder.setupGlyphOrder(names)
        builder.setupCharacterMap(cmap)
        builder.setupGlyf({n: TTGlyphPen(None).glyph() for n in names})
        builder.setupHorizontalMetrics({n: (500, 0) for n in names})
        builder.setupHorizontalHeader(ascent=800, descent=-200)
        builder.setupNameTable({"familyName": "Original", "styleName": "Regular"})
        builder.setupOS2()
        builder.setupPost()
        builder.setupMaxp()
        rules = " ".join(f"sub {n} by {n}.os;" for n in cmap.values())
        addOpenTypeFeaturesFromString(builder.font, "feature onum { " + rules + " } onum;")
        builder.save(file)
        for invalid in ("Original", "../renamed", ""):
            with self.assertRaises(ValueError):
                make(file, invalid, self.out, [400])
        output, = make(file, "Different", self.out, [400])
        with TTFont(output) as font:
            self.assertEqual(font["name"].getDebugName(1), "Different")
            self.assertEqual(font.getBestCmap(), {c: n + ".os" for c, n in cmap.items()})
        two, = make(file, "Different", self.path / "other", [400])
        self.assertEqual(Path(output).read_bytes(), Path(two).read_bytes())
        with self.assertRaises(FileExistsError):
            make(file, "Different", self.out, [400])
