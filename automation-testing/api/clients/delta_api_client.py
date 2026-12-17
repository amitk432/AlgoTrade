from __future__ import annotations

from fastapi.testclient import TestClient
from httpx import Response


class DeltaApiClient:
    """Reusable typed API automation client for Delta Research FastAPI endpoints."""

    def __init__(self, client: TestClient, token: str | None = None):
        self.client = client
        self.token = token

    @property
    def headers(self) -> dict[str, str]:
        if not self.token:
            return {}
        return {"Authorization": f"Bearer {self.token}"}

    def health(self) -> Response:
        return self.client.get("/health")

    def openapi(self) -> Response:
        return self.client.get("/openapi.json")

    def session(self) -> Response:
        return self.client.get("/api/auth/session", headers=self.headers)

    def profile(self) -> Response:
        return self.client.get("/api/profile", headers=self.headers)

    def list_algos(self) -> Response:
        return self.client.get("/api/algos", headers=self.headers)

    def create_algo(self, payload: dict) -> Response:
        return self.client.post("/api/algos", json=payload, headers=self.headers)

    def emergency_stop_algos(self) -> Response:
        return self.client.post("/api/algos/emergency-stop", headers=self.headers)

    def delete_algo(self, algo_id: int) -> Response:
        return self.client.delete(f"/api/algos/{algo_id}", headers=self.headers)

    def gold_backtest(self, payload: dict) -> Response:
        return self.client.post("/api/gold/backtest", json=payload, headers=self.headers)

    def straddle_entry_reference(self, payload: dict) -> Response:
        return self.client.post("/api/backtests/btc-atm-straddle/entry-reference", json=payload, headers=self.headers)
