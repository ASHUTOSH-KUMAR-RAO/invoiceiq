"""Text + word-box extraction. Synchronous and CPU-heavy: the worker runs it in a thread pool.

Per page: a PDF text layer wins when present (exact, instant); otherwise the page is rendered,
cleaned up (deskew, denoise, grayscale, contrast) and read by Tesseract.
"""

import io
import logging
import statistics
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any

import pdfplumber
import pypdfium2 as pdfium
import pytesseract
from PIL import Image, ImageFilter, ImageOps
from pytesseract import Output

from app.core.config import get_settings
from app.models import OcrEngine
from app.services.documents.files import PDFIUM_LOCK, Kind

log = logging.getLogger("app.ocr")

MIN_TEXT_CHARS = 12  # a page with fewer characters than this has no usable text layer
PREVIEW_WIDTH = 1200
THUMB_WIDTH = 320
MAX_RENDER_SIDE = 3600


class OcrError(Exception):
    """Permanent failure: retrying the same file will not help."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


class OcrTimeout(Exception):
    """One page took longer than OCR_PAGE_TIMEOUT. Transient: the job is retried."""


@dataclass
class PageResult:
    number: int
    width: int
    height: int
    text: str
    words: list[dict[str, Any]]
    engine: OcrEngine
    confidence: float | None
    preview: bytes = field(repr=False)


@lru_cache
def _languages() -> str:
    wanted = [lang for lang in get_settings().ocr_languages.split("+") if lang]
    try:
        installed = set(pytesseract.get_languages(config=""))
    except pytesseract.TesseractNotFoundError:
        raise OcrError(
            "ocr_unavailable", "The OCR engine is not installed on the server."
        ) from None
    use = [lang for lang in wanted if lang in installed]
    if not use:
        if not installed:
            raise OcrError("ocr_unavailable", "The OCR engine has no language data installed.")
        use = ["eng"] if "eng" in installed else [sorted(installed - {"osd"})[0]]
    return "+".join(use)


def _webp(img: Image.Image, width: int, quality: int) -> bytes:
    if img.width > width:
        img = img.resize((width, round(img.height * width / img.width)), Image.Resampling.LANCZOS)
    out = io.BytesIO()
    img.convert("RGB").save(out, "WEBP", quality=quality, method=4)
    return out.getvalue()


def make_thumbnail(preview: bytes) -> bytes:
    with Image.open(io.BytesIO(preview)) as img:
        return _webp(img, THUMB_WIDTH, 72)


def _box(x0: float, y0: float, x1: float, y1: float, w: float, h: float) -> list[float]:
    def clamp(v: float) -> float:
        return round(min(max(v, 0.0), 1.0), 4)

    return [clamp(x0 / w), clamp(y0 / h), clamp(x1 / w), clamp(y1 / h)]


# ───────────────────────── image clean-up ─────────────────────────
def estimate_skew(img: Image.Image) -> float:
    """Angle (degrees, counter-clockwise) that makes text lines horizontal.

    Projection profile: when lines are level, row sums are spiky; pick the rotation that
    maximises that spikiness. Coarse pass over ±5°, then a fine pass around the winner.
    """
    small = ImageOps.grayscale(img)
    small.thumbnail((800, 800))
    ink = ImageOps.invert(ImageOps.autocontrast(small)).point(lambda v: 255 if v > 128 else 0)

    def score(angle: float) -> float:
        rows = ink.rotate(angle, resample=Image.Resampling.BILINEAR, fillcolor=0)
        prof = rows.resize((1, rows.height), Image.Resampling.BOX).tobytes()
        return float(sum((a - b) ** 2 for a, b in zip(prof, prof[1:], strict=False)))

    coarse = sorted((a / 2 for a in range(-10, 11)), key=abs)  # ties resolve toward 0°
    best = max(coarse, key=score)
    fine = sorted((best + a / 10 for a in range(-5, 6)), key=lambda a: abs(a - best))
    best = max(fine, key=score)
    return 0.0 if abs(best) < 0.2 else best


def deskew(img: Image.Image) -> Image.Image:
    angle = estimate_skew(img)
    if angle == 0.0:
        return img
    return img.rotate(angle, resample=Image.Resampling.BICUBIC, fillcolor=(255, 255, 255))


def prepare_for_ocr(rgb: Image.Image) -> Image.Image:
    """Grayscale -> denoise -> contrast, upscaled when small (Tesseract wants ~300 dpi)."""
    gray = ImageOps.grayscale(rgb).filter(ImageFilter.MedianFilter(3))
    gray = ImageOps.autocontrast(gray, cutoff=1)
    if gray.width < 1500:
        factor = min(3.0, 1500 / gray.width)
        gray = gray.resize(
            (round(gray.width * factor), round(gray.height * factor)), Image.Resampling.LANCZOS
        )
    return gray


# ───────────────────────── reader ─────────────────────────
def _tesseract(gray: Image.Image) -> tuple[str, list[dict[str, Any]], float | None]:
    try:
        d = pytesseract.image_to_data(
            gray,
            lang=_languages(),
            config="--psm 3",
            output_type=Output.DICT,
            timeout=get_settings().ocr_page_timeout,
        )
    except RuntimeError as exc:
        if "timeout" in str(exc).lower():
            raise OcrTimeout from None
        raise
    except pytesseract.TesseractNotFoundError:
        raise OcrError(
            "ocr_unavailable", "The OCR engine is not installed on the server."
        ) from None

    words: list[dict[str, Any]] = []
    lines: dict[tuple[int, int, int], list[str]] = {}
    for i, raw in enumerate(d["text"]):
        text, conf = raw.strip(), float(d["conf"][i])
        if d["level"][i] != 5 or not text or conf < 0:
            continue
        x, y, w, h = d["left"][i], d["top"][i], d["width"][i], d["height"][i]
        words.append(
            {
                "text": text,
                "confidence": round(conf, 1),
                "bbox": _box(x, y, x + w, y + h, gray.width, gray.height),
            }
        )
        lines.setdefault((d["block_num"][i], d["par_num"][i], d["line_num"][i]), []).append(text)
    text_out = "\n".join(" ".join(ws) for ws in lines.values())
    confidence = round(statistics.fmean(w["confidence"] for w in words), 1) if words else None
    return text_out, words, confidence


class DocumentReader:
    """Opens a stored file once and yields pages. Use as a context manager, one thread at a time."""

    def __init__(self, data: bytes, kind: Kind) -> None:
        self.kind = kind
        self._plumber: Any = None
        self._pdfium: Any = None
        self._image: Image.Image | None = None
        self._text_cache: tuple[int, tuple[str, list[dict[str, Any]]]] | None = None
        try:
            if kind == "pdf":
                self._plumber = pdfplumber.open(io.BytesIO(data))
                with PDFIUM_LOCK:
                    self._pdfium = pdfium.PdfDocument(data)
                self.page_count = len(self._pdfium)
            else:
                self._image = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
                self.page_count = 1
        except OcrError:
            raise
        except Exception as exc:  # the upload check passed, so this is a damaged stored file
            self.close()
            raise OcrError("corrupt_file", "The file could not be opened for reading.") from exc

    def close(self) -> None:
        if self._plumber is not None:
            self._plumber.close()
        if self._pdfium is not None:
            with PDFIUM_LOCK:
                self._pdfium.close()

    def __enter__(self) -> "DocumentReader":
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def _render(self, index: int, target_width: int) -> Image.Image:
        with PDFIUM_LOCK:
            page = self._pdfium[index]
            try:
                w_pt, h_pt = page.get_size()
                scale = min(target_width / max(w_pt, 1), MAX_RENDER_SIDE / max(w_pt, h_pt, 1))
                rendered: Image.Image = page.render(scale=scale).to_pil()
                return rendered.convert("RGB")
            finally:
                page.close()

    def _pdf_text(self, index: int) -> tuple[str, list[dict[str, Any]]]:
        if self._text_cache and self._text_cache[0] == index:
            return self._text_cache[1]
        page = self._plumber.pages[index]
        try:
            w, h = float(page.width), float(page.height)
            text = page.extract_text() or ""
            words = [
                {
                    "text": wd["text"],
                    "confidence": 100.0,
                    "bbox": _box(wd["x0"], wd["top"], wd["x1"], wd["bottom"], w, h),
                }
                for wd in page.extract_words()
            ]
            self._text_cache = (index, (text, words))
            return text, words
        finally:
            page.flush_cache()

    def needs_ocr(self, index: int) -> bool:
        return self.kind != "pdf" or len(self._pdf_text(index)[0].strip()) < MIN_TEXT_CHARS

    def read_page(self, index: int) -> PageResult:
        """index is 0-based."""
        if self.kind == "pdf":
            text, words = self._pdf_text(index)
            if len(text.strip()) >= MIN_TEXT_CHARS:
                img = self._render(index, PREVIEW_WIDTH)
                return PageResult(
                    index + 1,
                    img.width,
                    img.height,
                    text,
                    words,
                    OcrEngine.PDF_TEXT,
                    100.0,
                    _webp(img, PREVIEW_WIDTH, 80),
                )
            rgb = self._render(index, round(get_settings().ocr_dpi * 8.5))  # ≈ letter width at dpi
        elif self._image is not None:
            rgb = self._image
        else:
            raise OcrError("corrupt_file", "The file could not be opened for reading.")
        rgb = deskew(rgb)  # boxes below refer to this orientation, so the preview uses it too
        text, words, confidence = _tesseract(prepare_for_ocr(rgb))
        preview = _webp(rgb, PREVIEW_WIDTH, 80)
        with Image.open(io.BytesIO(preview)) as p:
            size = p.size
        return PageResult(
            index + 1, size[0], size[1], text, words, OcrEngine.TESSERACT, confidence, preview
        )
