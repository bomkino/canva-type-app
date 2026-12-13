"""Make contact sheets and compare two exported PDFs on this device.

python tools/proof.py new.pdf --before old.pdf --out proof
"""

import argparse
import json
import math
from contextlib import ExitStack
from pathlib import Path

import pypdfium2 as pdfium
from PIL import ImageChops
from pypdf import PdfReader, PdfWriter
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen.canvas import Canvas


def render(doc, index, dpi):
    page = doc[index]
    try:
        width, height = page.get_size()
        if width * height * (dpi / 72) ** 2 > 42_000_000:
            raise ValueError("Page too large at this resolution. Reduce --dpi.")
        bitmap = page.render(scale=dpi / 72)
        try:
            return bitmap.to_pil().convert("RGB")
        finally:
            bitmap.close()
    finally:
        page.close()


def place(canvas, image, x, top, width, height, caption):
    scale = min(width / image.width, height / image.height)
    w, h = image.width * scale, image.height * scale
    left = x + (width - w) / 2
    y = top - (height + h) / 2
    # Downsample for paper only. Comparisons use the original rendered pixels.
    preview = image.copy()
    preview.thumbnail((math.ceil(w * 2), math.ceil(h * 2)))
    canvas.drawImage(ImageReader(preview), left, y, w, h)
    canvas.setStrokeColorRGB(0.82, 0.83, 0.84)
    canvas.rect(left, y, w, h)
    canvas.setFont("Helvetica", 8)
    canvas.drawString(x, top - height - 11, caption)


def proof(current: Path, before: Path | None, out: Path, columns=4, dpi=96):
    if not (1 <= columns <= 10 and 36 <= dpi <= 300):
        raise ValueError("Use 1–10 columns and 36–300 dpi.")
    if out.exists() and any(out.iterdir()):
        raise ValueError("Choose an empty output folder. Existing proofs stay intact.")
    out.mkdir(parents=True, exist_ok=True)
    with ExitStack() as stack:
        def document(path):
            doc = pdfium.PdfDocument(path)
            stack.callback(doc.close)
            if not len(doc):
                raise ValueError("Empty document.")
            return doc

        new = document(current)
        old = document(before) if before else None
        width, height = landscape(A4)
        margin, gap = 28, 14
        cell = (width - 2 * margin + gap) / columns - gap
        rows = max(1, int((height - 88) / (cell * 0.56 + 30)))
        row_h = (height - 88) / rows
        capacity = columns * rows
        sheet = Canvas(str(out / "contact.pdf"), pagesize=(width, height))
        compare = Canvas(str(out / "compare.pdf"), pagesize=(width, height)) if old else None
        changed, added, removed = [], [], []
        for i in range(max(len(new), len(old) if old else 0)):
            if i < len(new) and i % capacity == 0:
                if i:
                    sheet.showPage()
                sheet.setFillColorRGB(0.09, 0.12, 0.19)
                sheet.setFont("Helvetica-Bold", 16)
                sheet.drawString(margin, height - 36, "Contact sheet")
                sheet.setFont("Helvetica", 10)
                sheet.drawRightString(width - margin, height - 36, f"{i+1} - {min(i+capacity, len(new))}   /   {len(new)}")
            previous = render(old, i, dpi) if old and i < len(old) else None
            latest = render(new, i, dpi) if i < len(new) else None
            status = ""
            if old:
                if latest is None:
                    status = "Removed"
                    removed.append(i + 1)
                elif previous is None:
                    status = "Added"
                    added.append(i + 1)
                elif (latest.size != previous.size or
                      ImageChops.difference(previous, latest).getbbox() is not None):
                    status = "Changed"
                    changed.append(i + 1)
            if latest:
                row, col = divmod(i % capacity, columns)
                place(sheet, latest, margin + col * (cell + gap), height - 59 - row * row_h,
                      cell, row_h - 24, f"{i+1:02}   {status}")
            if status and compare:
                compare.setFont("Helvetica-Bold", 16)
                compare.drawString(margin, height - 36, f"Page {i+1}    /    {status}")
                panel_w = (width - margin * 2 - gap) / 2
                for col, (image, label) in enumerate(((previous, "Before"), (latest, "After"))):
                    if image:
                        place(compare, image, margin + col * (panel_w + gap), height - 58,
                              panel_w, height - 110, label)
                compare.showPage()
        sheet.save()
        if compare:
            if not (changed or added or removed):
                compare.drawString(margin, height - 36, f"No visible changes at {dpi} dpi.")
            compare.save()
        export = sorted(changed + added)
        if export:
            reader = PdfReader(current)
            writer = PdfWriter()
            for page in export:
                writer.add_page(reader.pages[page - 1])
            with (out / "changed.pdf").open("wb") as stream:
                writer.write(stream)
        result = dict(pages=len(new), dpi=dpi, compared=bool(old), changed=changed,
                      added=added, removed=removed, exported=export)
        (out / "pages.json").write_text(json.dumps(result, indent=2) + "\n")
        return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("current", type=Path)
    parser.add_argument("--before", type=Path)
    parser.add_argument("--out", type=Path, default=Path("proof"))
    parser.add_argument("--columns", type=int, default=4)
    parser.add_argument("--dpi", type=int, default=96)
    args = parser.parse_args()
    print(json.dumps(proof(args.current, args.before, args.out, args.columns, args.dpi)))
