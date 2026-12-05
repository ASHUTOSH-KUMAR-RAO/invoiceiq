"""Transactional email through Resend's HTTP API. Best effort: a failure is logged without the
message content and never reaches the request that triggered it."""

import asyncio
import html
import logging

import httpx

from app.core.config import get_settings

log = logging.getLogger("app.email")
_tasks: set[asyncio.Task[bool]] = set()
# Tests inject a transport so nothing leaves the process.
transport: httpx.AsyncBaseTransport | None = None


def enabled() -> bool:
    return bool(get_settings().resend_api_key)


async def send(to: str, subject: str, text: str, link: str | None = None) -> bool:
    s = get_settings()
    if not s.resend_api_key:
        return False
    body = f"<p>{html.escape(text)}</p>"
    if link:
        body += f'<p><a href="{html.escape(link, quote=True)}">Open in InvoiceIQ</a></p>'
    try:
        async with httpx.AsyncClient(
            base_url=s.resend_base_url, timeout=10, transport=transport
        ) as http:
            r = await http.post(
                "/emails",
                headers={"Authorization": f"Bearer {s.resend_api_key}"},
                json={"from": s.resend_from, "to": [to], "subject": subject, "html": body},
            )
        r.raise_for_status()
        return True
    except httpx.HTTPError as exc:
        log.warning("email not sent", extra={"error": type(exc).__name__})
        return False


def spawn(to: str, subject: str, text: str, link: str | None) -> None:
    task = asyncio.create_task(send(to, subject, text, link))
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


async def drain() -> None:
    while _tasks:
        await asyncio.gather(*list(_tasks), return_exceptions=True)
