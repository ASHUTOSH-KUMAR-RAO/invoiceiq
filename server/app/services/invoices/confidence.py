"""Per-field confidence: model certainty + OCR quality + whether independent rules agree."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Signals:
    model: float  # 0-1; what the model said (rules fallback uses a fixed baseline)
    ocr: float | None  # 0-1 mean OCR word confidence at the source; None if not located
    rules: float  # 1 = rules agree/valid, 0.5 = no opinion, 0 = rules disagree/invalid


def combine(sig: Signals) -> float:
    """50% model, 30% OCR, 20% rules. A value we cannot find in the text is capped at 0.55,
    because it may have been invented or computed rather than read."""
    ocr = sig.ocr if sig.ocr is not None else 0.5
    score = 0.5 * sig.model + 0.3 * ocr + 0.2 * sig.rules
    if sig.ocr is None:
        score = min(score, 0.55)
    return round(max(0.0, min(1.0, score)), 3)
