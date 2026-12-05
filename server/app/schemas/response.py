from typing import Any


def envelope(
    success: bool, message: str, data: Any = None, error: dict[str, Any] | None = None
) -> dict[str, Any]:
    """Every API response uses this shape: { success, message, data, error }."""
    return {"success": success, "message": message, "data": data, "error": error}
