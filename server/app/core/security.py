import asyncio
import hashlib
import secrets
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

from app.core.config import get_settings
from app.core.errors import AppError

_hasher = PasswordHasher()
# Verified against when no account exists, so login timing never reveals which emails exist.
DUMMY_HASH = _hasher.hash("timing-equalizer-not-a-real-password")


def utcnow() -> datetime:
    return datetime.now(UTC)


async def hash_password(password: str) -> str:
    return await asyncio.to_thread(_hasher.hash, password)


async def verify_password(password_hash: str, password: str) -> bool:
    def check() -> bool:
        try:
            return _hasher.verify(password_hash, password)
        except (VerificationError, InvalidHashError):
            return False

    return await asyncio.to_thread(check)


def needs_rehash(password_hash: str) -> bool:
    return _hasher.check_needs_rehash(password_hash)


def new_opaque_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


@dataclass(frozen=True)
class AccessClaims:
    user_id: uuid.UUID
    org_id: uuid.UUID


def create_access_token(user_id: uuid.UUID, org_id: uuid.UUID) -> tuple[str, int]:
    settings = get_settings()
    ttl = timedelta(minutes=settings.access_token_minutes)
    now = utcnow()
    payload = {
        "sub": str(user_id),
        "org": str(org_id),
        "typ": "access",
        "jti": uuid.uuid4().hex,
        "iat": now,
        "exp": now + ttl,
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm="HS256"), int(ttl.total_seconds())


def decode_access_token(token: str) -> AccessClaims:
    try:
        data = jwt.decode(
            token,
            get_settings().jwt_secret,
            algorithms=["HS256"],
            options={"require": ["exp", "iat", "sub", "org"]},
        )
        if data.get("typ") != "access":
            raise jwt.InvalidTokenError("wrong token type")
        return AccessClaims(uuid.UUID(data["sub"]), uuid.UUID(data["org"]))
    except (jwt.InvalidTokenError, ValueError):
        raise AppError(
            "Your session is invalid or has expired.", status_code=401, code="invalid_token"
        ) from None
