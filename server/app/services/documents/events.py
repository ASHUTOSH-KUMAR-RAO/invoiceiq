"""In-process pub/sub so each organization's open browser tabs see progress instantly.

ponytail: per-process only. With several server instances, add Postgres LISTEN/NOTIFY (needs the
direct DB URL, not the pooler); the client's polling fallback covers the gap until then.
"""

import asyncio
import uuid
from collections import defaultdict
from typing import Any


class EventHub:
    def __init__(self) -> None:
        self._subs: dict[uuid.UUID, set[asyncio.Queue[dict[str, Any]]]] = defaultdict(set)

    def subscribe(self, org_id: uuid.UUID) -> asyncio.Queue[dict[str, Any]]:
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=200)
        self._subs[org_id].add(q)
        return q

    def unsubscribe(self, org_id: uuid.UUID, q: asyncio.Queue[dict[str, Any]]) -> None:
        self._subs[org_id].discard(q)
        if not self._subs[org_id]:
            del self._subs[org_id]

    def publish(self, org_id: uuid.UUID, event: dict[str, Any]) -> None:
        for q in self._subs.get(org_id, ()):
            try:
                q.put_nowait(event)
            except asyncio.QueueFull:  # a stuck consumer must never block the worker
                pass


hub = EventHub()
