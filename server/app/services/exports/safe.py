"""Spreadsheet formula-injection guard: a text cell that starts with = + - @ (or a tab / carriage
return) would be run as a formula by Excel / Sheets, so it gets a leading apostrophe."""

from typing import Any

DANGEROUS = ("=", "+", "-", "@", "\t", "\r")


def text(v: Any) -> Any:
    return "'" + v if isinstance(v, str) and v.startswith(DANGEROUS) else v
