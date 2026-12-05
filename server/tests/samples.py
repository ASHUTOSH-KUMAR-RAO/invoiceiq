"""Sample invoices generated in code: no binary fixtures are checked in."""

import io

from PIL import Image, ImageDraw, ImageFont
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

LINES = [
    "ACME TRADERS PVT LTD",
    "TAX INVOICE",
    "Invoice No: INV-2026-0042",
    "Date: 05/12/2026",
    "Total Amount: 12500.00",
]


def digital_pdf(pages: int = 1, password: str | None = None, lines: list[str] = LINES) -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4, encrypt=password)
    for p in range(pages):
        y = 780
        for line in lines:
            c.setFont("Helvetica", 14)
            c.drawString(60, y, line if p == 0 else f"{line} (page {p + 1})")
            y -= 28
        c.showPage()
    c.save()
    return buf.getvalue()


def scanned_image(lines: list[str] = LINES, size: tuple[int, int] = (1240, 800)) -> Image.Image:
    """A scanned-looking page: dark text on white, drawn with a scalable font."""
    img = Image.new("RGB", size, "white")
    draw = ImageDraw.Draw(img)
    font = ImageFont.load_default(size=44)
    y = 60
    for line in lines:
        draw.text((70, y), line, fill="black", font=font)
        y += 90
    return img


def scanned_png(rotate: float = 0.0) -> bytes:
    img = scanned_image()
    if rotate:
        img = img.rotate(rotate, expand=False, fillcolor="white")
    out = io.BytesIO()
    img.save(out, "PNG")
    return out.getvalue()


def _picture_page(c: canvas.Canvas) -> None:
    png = io.BytesIO()
    scanned_image(size=(1240, 1754)).save(png, "PNG")
    png.seek(0)
    c.drawImage(ImageReader(png), 0, 0, width=A4[0], height=A4[1])
    c.showPage()


def image_only_pdf() -> bytes:
    """A 'scanned' PDF: the page holds nothing but a picture, so there is no text layer."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    _picture_page(c)
    c.save()
    return buf.getvalue()


def mixed_pdf() -> bytes:
    """Page 1 has a text layer, page 2 is a picture."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    c.setFont("Helvetica", 14)
    for i, line in enumerate(LINES):
        c.drawString(60, 780 - 28 * i, line)
    c.showPage()
    _picture_page(c)
    c.save()
    return buf.getvalue()


def jpeg_with_exif() -> bytes:
    """A JPEG carrying GPS + camera EXIF and an orientation flag (rotate 90°)."""
    exif = Image.Exif()
    exif[0x010F] = "SecretCam"  # Make
    exif[0x0112] = 6  # Orientation: rotate 90° CW to display
    gps = exif.get_ifd(0x8825)
    gps[1], gps[2], gps[3], gps[4] = "N", (12.0, 58.0, 0.0), "E", (77.0, 35.0, 0.0)
    out = io.BytesIO()
    scanned_image(size=(600, 300)).save(out, "JPEG", exif=exif)
    return out.getvalue()


def invoice_files() -> dict[str, bytes]:
    """Phase 4 browser-test invoices: one clean, one with a wrong total, one duplicate number."""
    from tests.invoice_samples import Sample, all_samples

    clean, inter = all_samples()[0], all_samples()[1]
    bad = Sample(
        "bad",
        clean.expected,
        [ln.replace("Grand Total Rs. 2,419.00", "Grand Total Rs. 2,500.00") for ln in clean.lines],
        clean.items,
    )
    bad.lines[3] = "Invoice No: INV-2026-0099"
    dup = Sample("dup", clean.expected, [*clean.lines, "Duplicate copy"], clean.items)
    return {
        "inv-clean.pdf": clean.pdf(),
        "inv-inter.pdf": inter.pdf(),
        "inv-bad.pdf": bad.pdf(),
        "inv-dup.pdf": dup.pdf(),
    }


if __name__ == "__main__":  # writes the files the browser e2e suite uploads
    import pathlib
    import sys

    out = pathlib.Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    files = {
        "digital.pdf": digital_pdf(pages=2),
        "scan.png": scanned_png(),
        "tilted.png": scanned_png(rotate=3),
        "mixed.pdf": mixed_pdf(),
        "scan.pdf": image_only_pdf(),
        "locked.pdf": digital_pdf(password="secret"),
        "photo.jpg": jpeg_with_exif(),
        "notes.txt": b"not an invoice",
        **invoice_files(),
    }
    for name, data in files.items():
        (out / name).write_bytes(data)
