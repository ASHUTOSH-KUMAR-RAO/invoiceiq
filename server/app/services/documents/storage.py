"""Private object storage. Keys are random and server-generated; files are only ever served by
authenticated API routes, never through public URLs."""

import asyncio
import secrets
from functools import lru_cache
from pathlib import Path
from typing import Protocol
from urllib.parse import quote

import httpx

from app.core.config import get_settings


class StorageError(Exception):
    """Transient storage failure (the job queue retries these)."""


class Storage(Protocol):
    async def put(self, key: str, data: bytes, content_type: str) -> None: ...
    async def get(self, key: str) -> bytes: ...
    async def delete(self, key: str) -> None: ...


def new_key(org_id: object, suffix: str) -> str:
    """`<org>/<128-bit random>.<ext>`: never derived from user input."""
    return f"{org_id}/{secrets.token_hex(16)}.{suffix}"


class LocalStorage:
    def __init__(self, root: str) -> None:
        self.root = Path(root).resolve()

    def _path(self, key: str) -> Path:
        path = (self.root / key).resolve()
        if not path.is_relative_to(self.root):  # defence in depth: keys are generated anyway
            raise StorageError("invalid storage key")
        return path

    async def put(self, key: str, data: bytes, content_type: str) -> None:
        def write() -> None:
            path = self._path(key)
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_suffix(path.suffix + ".part")
            tmp.write_bytes(data)
            tmp.replace(path)

        await asyncio.to_thread(write)

    async def get(self, key: str) -> bytes:
        try:
            return await asyncio.to_thread(self._path(key).read_bytes)
        except FileNotFoundError as exc:
            raise StorageError("file not found in storage") from exc

    async def delete(self, key: str) -> None:
        await asyncio.to_thread(self._path(key).unlink, missing_ok=True)


class SupabaseStorage:
    """Supabase Storage REST API with the service key, against a *private* bucket."""

    def __init__(self, url: str, service_key: str, bucket: str) -> None:
        self._bucket = bucket
        self._http = httpx.AsyncClient(
            base_url=f"{url.rstrip('/')}/storage/v1/object",
            headers={"Authorization": f"Bearer {service_key}", "apikey": service_key},
            timeout=30,
        )

    def _url(self, key: str) -> str:
        return f"/{self._bucket}/{quote(key)}"

    async def put(self, key: str, data: bytes, content_type: str) -> None:
        try:
            r = await self._http.post(
                self._url(key),
                content=data,
                headers={"Content-Type": content_type, "x-upsert": "true"},
            )
            r.raise_for_status()
        except httpx.HTTPError as exc:
            raise StorageError(f"upload failed: {type(exc).__name__}") from exc

    async def get(self, key: str) -> bytes:
        try:
            r = await self._http.get(f"/authenticated{self._url(key)}")
            r.raise_for_status()
            return r.content
        except httpx.HTTPError as exc:
            raise StorageError(f"download failed: {type(exc).__name__}") from exc

    async def delete(self, key: str) -> None:
        try:
            r = await self._http.delete(self._url(key))
            if r.status_code != 404:
                r.raise_for_status()
        except httpx.HTTPError as exc:
            raise StorageError(f"delete failed: {type(exc).__name__}") from exc


@lru_cache
def get_storage() -> Storage:
    s = get_settings()
    if s.storage_backend == "supabase":
        if not (s.supabase_url and s.supabase_service_key):
            raise SystemExit(
                "STORAGE_BACKEND=supabase needs SUPABASE_URL and SUPABASE_SERVICE_KEY."
            )
        return SupabaseStorage(s.supabase_url, s.supabase_service_key, s.supabase_bucket)
    return LocalStorage(s.storage_local_dir)
