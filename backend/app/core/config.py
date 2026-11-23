from pydantic import SecretStr
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    database_url: str
    api_token: SecretStr
    redis_url: str = "redis://redis:6379/0"
    delta_ws_url: str = "wss://socket.india.delta.exchange"
    delta_url: str = "https://api.india.delta.exchange"


settings = Settings()
