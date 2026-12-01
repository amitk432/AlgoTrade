from __future__ import annotations

from fastapi.testclient import TestClient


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

    def health(self):
        return self.client.get("/health")

    def openapi(self):
        return self.client.get("/openapi.json")

    def session(self):
        return self.client.get("/api/auth/session", headers=self.headers)

    def profile(self):
        return self.client.get("/api/profile", headers=self.headers)

    def list_algos(self):
        return self.client.get("/api/algos", headers=self.headers)

    def create_algo(self, payload: dict):
        return self.client.post("/api/algos", json=payload, headers=self.headers)

    def emergency_stop_algos(self):
        return self.client.post("/api/algos/emergency-stop", headers=self.headers)

    def delete_algo(self, algo_id: int):
        return self.client.delete(f"/api/algos/{algo_id}", headers=self.headers)

    def list_journal(self):
        return self.client.get("/api/journal", headers=self.headers)

    def create_journal(self, payload: dict):
        return self.client.post("/api/journal", json=payload, headers=self.headers)

    def delete_journal(self, entry_id: int):
        return self.client.delete(f"/api/journal/{entry_id}", headers=self.headers)

    def option_buying(self, payload: dict):
        return self.client.post("/api/backtests/option-buying", json=payload, headers=self.headers)

    def monte_carlo(self, payload: dict):
        return self.client.post("/api/backtests/monte-carlo", json=payload, headers=self.headers)

    def walk_forward(self, payload: dict):
        return self.client.post("/api/backtests/walk-forward", json=payload, headers=self.headers)

    def preview_automation(self, payload: dict):
        return self.client.post("/api/backtests/automation/preview", json=payload, headers=self.headers)

    def straddle_entry_reference(self, payload: dict):
        return self.client.post("/api/backtests/btc-atm-straddle/entry-reference", json=payload, headers=self.headers)
