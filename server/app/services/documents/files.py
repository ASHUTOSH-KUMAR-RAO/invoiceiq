"""Upload validation. The file's real type comes from its magic bytes, never its name or the
client-supplied Content-Type. Everything here is synchronous and CPU-bound: call via a thread."""

import hashlib
import io
import re
import threading
from dataclasses import dataclass
from typing import Literal

import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_raw
from PIL import Image, ImageOps, UnidentifiedImageError

from app.core.config import get_settings
from app.core.errors import AppError

Image.MAX_IMAGE_PIXELS = get_settings().max_image_pixels  # decompression-bomb guard

# PDFium is not thread-safe: every call into it goes through this lock.
PDFIUM_LOCK = threading.RLock()

Kind = Literal["pdf", "jpeg", "png", "webp"]
CONTENT_TYPES: dict[Kind, str] = {
    "pdf": "application/pdf",
    "jpeg": "image/jpeg",
    "png": "image/png",
    "webp": "image/webp",
}
EXTENSIONS: dict[Kind, str] = {"pdf": "pdf", "jpeg": "jpg", "png": "png", "webp": "webp"}


@dataclass(frozen=True)
class ValidatedFile:
    kind: Kind
    content_type: str
    extension: str
    data: bytes  # bytes to store (images are re-encoded without metadata)
    sha256: str  # of the bytes as uploaded, so re-uploading the same file is detected
    page_count: int
    original_size: int


def reject(code: str, message: str, status: int = 422) -> AppError:
    return AppError(message, status_code=status, code=code)


def sniff(data: bytes) -> Kind | None:
    if data.startswith(b"%PDF-"):
        return "pdf"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


def clean_filename(name: str | None) -> str:
    """Display-only: the name is never used in a path. Strip directories and control chars."""
    base = re.split(r"[\/]", name or "")[-1]
    base = re.sub(r"[\x00-\x1f\x7f]", "", base).strip()
    return base[:200] or "invoice"


def _check_pdf(data: bytes, max_pages: int) -> int:
    with PDFIUM_LOCK:
        try:
            pdf = pdfium.PdfDocument(data)
        except pdfium.PdfiumError as exc:
            if exc.err_code == pdfium_raw.FPDF_ERR_PASSWORD:
                raise reject(
                    "encrypted_pdf",
                    "This PDF is password-protected. Remove the password and retry.",
                ) from None
            raise reject("corrupt_file", "This PDF is damaged and can't be read.") from None
        try:
            pages = len(pdf)
            if pages == 0:
                raise reject("corrupt_file", "This PDF has no pages.")
            if pages > max_pages:
                raise reject(
                    "too_many_pages", f"This PDF has {pages} pages. The limit is {max_pages}."
                )
            try:
                pdf[0].close()  # the first page must parse, otherwise OCR would fail later
            except pdfium.PdfiumError:
                raise reject("corrupt_file", "This PDF is damaged and can't be read.") from None
            return pages
        finally:
            pdf.close()


def _clean_image(data: bytes, kind: Kind) -> bytes:
    """Decode, apply EXIF rotation, then re-encode without any metadata (GPS, camera, ...)."""
    try:
        with Image.open(io.BytesIO(data)) as probe:
            probe.verify()  # cheap structural check before the full decode
        with Image.open(io.BytesIO(data)) as opened:
            opened.seek(0)  # animated files: first frame only
            img = ImageOps.exif_transpose(opened)
            if img.width < 1 or img.height < 1:
                raise reject("corrupt_file", "This image is empty.")
            out = io.BytesIO()
            if kind == "jpeg":
                img.convert("RGB").save(out, "JPEG", quality=95, optimize=True)
            elif kind == "png":
                img.save(out, "PNG", optimize=True)
            else:
                img.save(out, "WEBP", quality=95)
            return out.getvalue()
    except AppError:
        raise
    except Image.DecompressionBombError:
        raise reject("image_too_large", "This image has too many pixels to process.") from None
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError, EOFError):
        raise reject("corrupt_file", "This image is damaged and can't be read.") from None


def validate_upload(data: bytes) -> ValidatedFile:
    settings = get_settings()
    if not data:
        raise reject("empty_file", "This file is empty.")
    if len(data) > settings.max_upload_bytes:
        raise reject(
            "file_too_large", f"This file is larger than {settings.max_upload_mb} MB.", 413
        )
    kind = sniff(data)
    if kind is None:
        raise reject("unsupported_type", "Only PDF, JPG, PNG and WEBP files are supported.", 415)
    if kind == "pdf":
        pages, stored = _check_pdf(data, settings.max_pdf_pages), data
    else:
        pages, stored = 1, _clean_image(data, kind)
    return ValidatedFile(
        kind=kind,
        content_type=CONTENT_TYPES[kind],
        extension=EXTENSIONS[kind],
        data=stored,
        sha256=hashlib.sha256(data).hexdigest(),
        page_count=pages,
        original_size=len(data),
    )
