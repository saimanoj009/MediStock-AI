import os
from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    database_url: str = "sqlite:///./medistock.db"
    cors_origins: str = "http://localhost:5173"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash"

    # Authentication & session settings
    jwt_secret_key: str = ""
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 480
    session_cookie_name: str = "medistock_session"
    csrf_cookie_name: str = "medistock_csrf"
    cookie_secure: bool = False
    cookie_samesite: str = "lax"

    # Optional one-time administrator bootstrap from environment
    bootstrap_admin_email: str = ""
    bootstrap_admin_password: str = ""
    bootstrap_admin_name: str = "System Administrator"

    # Rate limits
    rate_limit_insights_per_min: int = 15
    rate_limit_simulate_per_min: int = 30
    rate_limit_login_per_min: int = 10

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    @model_validator(mode="after")
    def validate_runtime_policy(self):
        # Normalize standard PostgreSQL schemes for SQLAlchemy + psycopg v3
        if self.database_url.startswith("postgres://"):
            self.database_url = "postgresql+psycopg://" + self.database_url[len("postgres://") :]
        elif self.database_url.startswith("postgresql://"):
            self.database_url = "postgresql+psycopg://" + self.database_url[len("postgresql://") :]

        is_vercel = os.environ.get("VERCEL") == "1" or bool(os.environ.get("VERCEL_ENV"))
        is_prod = is_vercel or os.environ.get("ENVIRONMENT", "").strip().lower() == "production"
        if is_vercel and self.database_url.startswith("sqlite"):
            raise ValueError(
                "Local SQLite cannot be used on Vercel; set DATABASE_URL to an external managed PostgreSQL database."
            )
        if is_prod and len(self.jwt_secret_key.strip()) < 32:
            raise ValueError(
                "JWT_SECRET_KEY must be set to at least 32 characters in production environments."
            )
        if "COOKIE_SECURE" not in os.environ:
            has_https_origin = any(
                origin.strip().lower().startswith("https://")
                for origin in self.cors_origins.split(",")
                if origin.strip()
            )
            if is_prod or has_https_origin:
                self.cookie_secure = True

        samesite = self.cookie_samesite.strip().lower()
        if samesite not in ("lax", "strict", "none"):
            raise ValueError("COOKIE_SAMESITE must be one of: lax, strict, none.")
        if samesite == "none" and not self.cookie_secure:
            raise ValueError("COOKIE_SECURE must be true when COOKIE_SAMESITE is 'none'.")
        self.cookie_samesite = samesite
        return self

    @property
    def allowed_origins(self) -> list[str]:
        origins = [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]
        for env_key in ("VERCEL_URL", "VERCEL_PROJECT_PRODUCTION_URL", "VERCEL_BRANCH_URL"):
            host = os.environ.get(env_key, "").strip()
            if host:
                url = host if host.startswith("http") else f"https://{host}"
                if url not in origins:
                    origins.append(url)
        return origins


settings = Settings()
