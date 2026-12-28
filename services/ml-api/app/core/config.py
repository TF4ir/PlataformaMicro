"""Central application settings and environment configuration."""

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def strip_optional_quotes(value: object) -> str:
    """Trim whitespace and matching accidental quotes from env string values."""
    if value is None:
        return ""
    cleaned = str(value).strip()
    if len(cleaned) >= 2 and cleaned[0] == cleaned[-1] and cleaned[0] in ("'", '"'):
        cleaned = cleaned[1:-1].strip()
    return cleaned


DEV_DEFAULT_JWT_SECRET = "super-secret-jwt-token-with-at-least-32-characters-long"


class Settings(BaseSettings):
    """Application configuration loaded from environment variables."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    API_V1_PREFIX: str = "/api/v1"
    ENVIRONMENT: str = "development"
    DEBUG: bool = True
    DATABASE_URL: str = "postgresql://postgres:postgres@127.0.0.1:5432/plataformamicro_test"
    # AWS Secrets Manager integration for secure DSN resolution
    DATABASE_SECRET_ARN: str | None = None
    AWS_REGION: str = "us-east-2"
    SUPABASE_URL: str = "http://localhost:54321"
    SUPABASE_SERVICE_ROLE_KEY: str = ""
    SUPABASE_JWT_SECRET: str = DEV_DEFAULT_JWT_SECRET
    # HS256 is legacy and disabled in production by default (use ES256/RS256 via JWKS).
    ALLOW_HS256_JWT_IN_PRODUCTION: bool = False
    # Optional override. Derived from SUPABASE_URL when empty:
    # {SUPABASE_URL}/auth/v1/.well-known/jwks.json
    SUPABASE_JWKS_URL: str = ""
    DEFAULT_LEASE_DURATION_SECONDS: int = 300
    MAX_JOB_ATTEMPTS: int = 3
    REPOSITORY_BACKEND: str = "postgres"  # "postgres" | "memory"
    CORS_ORIGINS: str = "http://localhost:3000,http://127.0.0.1:3000,https://plataformamicro.fabriziovalerio-c.workers.dev"
    ENABLE_CORS_MIDDLEWARE: bool = True
    CONTENT_GENERATION_WORKER_ENABLED: bool = True

    # Retention Prediction & Spaced Repetition Thresholds (AGENTS.md Rule 5.1)
    DEFAULT_TAU_THRESHOLD: float = 0.650
    ADAPTATION_COOLDOWN_HOURS: int = 24
    # Phase 1 Experimental Pilot settings (configurable, zero hardcoding)
    DASHBOARD_DECAY_REFRESH_MINUTES: int = 60
    DASHBOARD_DECAY_TIMEOUT_SECONDS: float = 2.5
    DEFAULT_RELEARNING_MASTERY_PERCENT: float = 80.0
    TIME_LIMIT_GRACE_SECONDS: int = 15

    # Database connection pooling & Supavisor settings
    DB_POOL_MIN_SIZE: int = 1
    DB_POOL_MAX_SIZE: int = 5
    DB_POOL_MODE: str = "auto"  # "auto" | "session" | "transaction"
    DB_STATEMENT_CACHE_SIZE: int | None = None
    DB_SSL_MODE: str = "auto"  # "auto" | "require" | "disable"
    DB_COMMAND_TIMEOUT: float = 30.0
    DB_CONNECT_TIMEOUT: float = 10.0
    # Recycle idle/aged connections. Serverless environments (AWS Lambda)
    # freeze the event loop, so a short lifetime prevents reusing connections
    # that Supabase/Supavisor already closed while the environment was frozen.
    DB_MAX_INACTIVE_CONNECTION_LIFETIME: float = 300.0
    DB_MAX_QUERIES: int = 50000
    # Extra attempts for a stale connection after a Lambda thaw.
    DB_STALE_RETRY_ATTEMPTS: int = 1

    # Model Artifacts Storage
    MODEL_ARTIFACTS_DIR: str | None = None

    # LLM Provider Configuration
    LLM_PROVIDER: str = "mock"  # "mock" | "gemini" | "openai"
    LLM_MODEL_ID: str = "gemini-3.5-flash-lite"
    GEMINI_API_KEY: str = ""
    OPENAI_API_KEY: str = ""
    ALLOW_MOCK_LLM_IN_PRODUCTION: bool = False
    LLM_TIMEOUT_SECONDS: float = 25.0
    LLM_MAX_RETRIES: int = 1
    LLM_MAX_OUTPUT_TOKENS: int = 4096

    # AI / LLM Anti-Abuse Rate Limits & Prompt Security
    LLM_RATE_LIMIT_ENABLED: bool = True
    LLM_RATE_LIMIT_PER_MINUTE_PER_USER: int = 6
    LLM_RATE_LIMIT_PER_HOUR_PER_USER: int = 25
    LLM_RATE_LIMIT_PER_DAY_PER_USER: int = 80
    LLM_RATE_LIMIT_PER_DAY_PER_TENANT: int = 300

    @field_validator(
        "LLM_PROVIDER",
        "LLM_MODEL_ID",
        "GEMINI_API_KEY",
        "OPENAI_API_KEY",
        mode="before",
    )
    @classmethod
    def _sanitize_llm_env_strings(cls, value: object) -> str:
        return strip_optional_quotes(value)


settings = Settings()
