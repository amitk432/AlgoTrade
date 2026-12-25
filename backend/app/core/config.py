from pathlib import Path
from urllib.parse import quote

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings


def normalize_async_db_url(raw_url: str) -> tuple[str, dict]:
    """Encode credentials safely (handling '@' in passwords) and configure asyncpg for Supabase."""
    cleaned = raw_url.strip().strip('"').strip("'")
    if "://" not in cleaned:
        return cleaned, {}
    scheme, rest = cleaned.split("://", 1)
    query = ""
    if "?" in rest:
        rest_no_q, query = rest.split("?", 1)
    else:
        rest_no_q = rest
    if "@" in rest_no_q:
        userinfo, hostpart = rest_no_q.rsplit("@", 1)
        if ":" in userinfo:
            user, password = userinfo.split(":", 1)
            encoded = f"{quote(user, safe='')}:{quote(password, safe='')}@{hostpart}"
        else:
            encoded = f"{quote(userinfo, safe='')}@{hostpart}"
    else:
        hostpart = rest_no_q
        encoded = rest_no_q
    target_scheme = "postgresql+asyncpg" if scheme in ("postgres", "postgresql", "postgresql+asyncpg") else scheme
    connect_args: dict = {}
    is_supabase = "supabase.com" in hostpart or "supabase.co" in hostpart or "sslmode=require" in query
    if is_supabase:
        connect_args = {
            "ssl": "require",
            "statement_cache_size": 0,
            "timeout": 30,
            "command_timeout": 60,
        }
    elif target_scheme == "postgresql+asyncpg":
        connect_args = {"timeout": 10, "command_timeout": 60}
    return f"{target_scheme}://{encoded}", connect_args


class Settings(BaseSettings):
    app_mode: str = "full"  # "full" | "algo" | "backtesting"
    database_url: str = ""
    postgres_host: str = "postgres"
    postgres_port: int = 5432
    postgres_user: str = "postgres"
    postgres_password: SecretStr | None = None
    postgres_db: str = "algotrade"
    direct_url: str = ""
    api_token: SecretStr
    auth_secret: SecretStr | None = None
    session_ttl_days: int = 30
    redis_url: str = "redis://redis:6379/0"
    protection_interval_ms: int = 200
    # Gold / XAUT workspace. Data lives apart from the read-only BTC archives.
    # Gold Options support Paper & Live straddle execution; Gold Futures backtesting is research-only (see docs/architecture/GOLD_WORKSPACE.md).
    gold_data_dir: Path = Path("gold-data")
    gold_enabled: bool = True
    mt5_enabled: bool = False
    mt5_data_dir: Path = Path("mt5-data")
    mt5_live_data_dir: Path = Path("mt5-live-data")
    mt5_connections_enabled: bool = False
    mt5_live_execution_enabled: bool = False
    mt5_max_bars: int = Field(default=100000, ge=1, le=500000)
    operator_trading_mode: str = "close_only"  # env OPERATOR_TRADING_MODE for headless API_TOKEN use of env Delta keys
    backtest_data_source: str = "auto"
    low_memory_mode: bool = False
    backtest_export_dir: Path = Path("/srv/backtest-exports")

    delta_api_key: SecretStr | None = None
    delta_api_secret: SecretStr | None = None
    delta_ws_url: str = "wss://public-socket.india.delta.exchange"
    delta_url: str = "https://api.india.delta.exchange"
    delta_credentials_path: Path = Path("options-data/delta-settings/credentials")

    next_public_supabase_url: str = ""
    next_public_supabase_publishable_key: str = ""
    supabase_secret_key: SecretStr | None = None

    google_client_id: str = ""
    google_client_secret: SecretStr | None = None
    google_redirect_uri: str = "http://localhost:8080/auth/google/callback"
    # Local development only: with no SMTP server, return one-time codes in the API response. Never set in production.
    dev_email_otp: bool = False
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: SecretStr | None = None
    smtp_use_tls: bool = True
    # Optional second provider (e.g. Mailjet), used only when the primary cannot be reached or rejects the login.
    smtp_fallback_host: str = ""
    smtp_fallback_port: int = 587
    smtp_fallback_user: str = ""
    smtp_fallback_password: SecretStr | None = None

    nvidia_nim_api_key: SecretStr | None = None
    nvidia_nim_model: str = "nvidia/nemotron-3-ultra-550b-a55b"
    nvidia_nim_url: str = "https://integrate.api.nvidia.com/v1"
    nvidia_nim_credentials_path: Path = Path("options-data/delta-settings/nvidia-nim-credentials")

    @model_validator(mode="after")
    def _retired_ws_host(self) -> "Settings":
        # Deployed .env files still pin the host Delta retired on 31 Oct 2026; it rejects order-book channels.
        self.delta_ws_url = self.delta_ws_url.replace("//socket.india.", "//public-socket.india.")
        return self

    @model_validator(mode="after")
    def _resolve_database_url(self) -> "Settings":
        if not self.database_url.strip():
            pw = self.postgres_password.get_secret_value() if self.postgres_password else ""
            if not pw:
                raise ValueError("Set DATABASE_URL or POSTGRES_PASSWORD.")
            user = quote(self.postgres_user, safe="")
            self.database_url = (
                f"postgresql+asyncpg://{user}:{quote(pw, safe='')}@{self.postgres_host}:{self.postgres_port}/{self.postgres_db}"
            )
        return self


settings = Settings()
