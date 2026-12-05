from functools import lru_cache
from typing import Annotated

from pydantic import Field, ValidationError, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


def _async_url(url: str) -> str:
    for prefix in ("postgresql://", "postgres://"):
        if url.startswith(prefix):
            return "postgresql+asyncpg://" + url.removeprefix(prefix)
    return url


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    environment: str = "development"
    log_level: str = "INFO"
    database_url: str = Field(description="Async app connection string (pooler URL on Supabase)")
    direct_url: str | None = Field(default=None, description="Direct URL used by Alembic")
    client_url: Annotated[list[str], NoDecode] = Field(default=["http://localhost:5173"])
    trust_proxy: bool = False
    rate_limit: str = "120/minute"
    rate_limit_enabled: bool = True
    jwt_secret: str = Field(min_length=32, description="HS256 signing key for access tokens")
    access_token_minutes: int = 15
    refresh_token_days: int = 7
    invitation_days: int = 7

    @field_validator("database_url", "direct_url")
    @classmethod
    def _normalize_db(cls, v: str | None) -> str | None:
        return _async_url(v) if v else v

    @field_validator("client_url", mode="before")
    @classmethod
    def _split_origins(cls, v: object) -> object:
        if isinstance(v, str):
            return [o.strip().rstrip("/") for o in v.split(",") if o.strip()]
        return v

    @property
    def cookie_secure(self) -> bool:
        return self.environment == "production"

    @property
    def alembic_url(self) -> str:
        return self.direct_url or self.database_url


@lru_cache
def get_settings() -> Settings:
    try:
        return Settings()
    except ValidationError as exc:
        missing = ", ".join(str(e["loc"][0]).upper() for e in exc.errors())
        raise SystemExit(
            f"\nInvalid or missing environment variables: {missing}\n"
            "Copy server/.env.example to server/.env and fill in the values.\n"
        ) from None
