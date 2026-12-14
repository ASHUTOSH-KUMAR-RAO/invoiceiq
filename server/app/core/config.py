from functools import lru_cache
from typing import Annotated, Literal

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

    # Storage: "local" for development, "supabase" in production (private bucket).
    storage_backend: Literal["local", "supabase"] = "local"
    storage_local_dir: str = "storage"
    supabase_url: str | None = None
    supabase_service_key: str | None = None
    supabase_bucket: str = "invoices"

    # Uploads
    max_upload_mb: int = 10
    max_pdf_pages: int = 20
    max_files_per_request: int = 10
    max_image_pixels: int = 40_000_000
    upload_rate_limit: str = "30/minute"

    # OCR pipeline / job queue
    worker_enabled: bool = True
    ocr_concurrency: int = Field(default=2, ge=1, le=16)
    ocr_page_timeout: int = 60
    ocr_max_attempts: int = 3
    ocr_languages: str = "eng+hin"
    ocr_dpi: int = 200
    worker_poll_seconds: float = 1.0
    stale_job_seconds: int = 180
    events_max_seconds: int = 600

    # Phase 4: AI extraction. Without GROQ_API_KEY the rule-based extractor is used.
    groq_api_key: str | None = None
    groq_model: str = "openai/gpt-oss-120b"
    groq_base_url: str = "https://api.groq.com/openai/v1"
    groq_timeout: float = 45.0
    ai_max_attempts: int = Field(default=3, ge=1, le=5)
    ai_backoff_seconds: float = 1.0
    ai_concurrency: int = Field(default=4, ge=1, le=32)
    ai_org_per_minute: int = Field(default=20, ge=1)
    ai_max_chars: int = 24_000
    low_confidence: float = 0.6

    # Phase 5: email through Resend (without a key, notifications are in-app only) and due dates.
    resend_api_key: str | None = None
    resend_from: str = "InvoiceIQ <onboarding@resend.dev>"
    resend_base_url: str = "https://api.resend.com"
    due_soon_days: int = 7
    overdue_check_seconds: int = 900

    # Phase 7: one-click sign-in as the demo admin (needs the workspace from `npm run seed:demo`).
    demo_login_enabled: bool = False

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
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024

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
