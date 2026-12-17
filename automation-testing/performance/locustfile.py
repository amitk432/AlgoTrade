"""Bounded QA load. The gateway must advertise the isolated Compose identity."""
import os
import sys
from pathlib import Path

from locust import HttpUser, between, events, task

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from targets import isolated_origin


@events.init.add_listener
def validate_target(environment, **_kwargs):
    try:
        isolated_origin(environment.host or "")
    except ValueError as exc:
        raise SystemExit(str(exc)) from exc


class DeltaResearchUser(HttpUser):
    wait_time = between(0.5, 2.0)

    def on_start(self):
        self.client.trust_env = False
        probe = self.client.get("/qa-isolation", timeout=5, allow_redirects=False, name="QA isolation marker")
        if probe.status_code != 200 or probe.text.strip() != "delta-research-isolated-qa":
            raise SystemExit("The load target did not confirm the QA environment")
        self.headers = {"Authorization": "Bearer " + os.getenv("TEST_OPERATOR_TOKEN", "qa-synthetic-operator")}

    @task(3)
    def health(self):
        self.client.get("/api/health", timeout=5, allow_redirects=False)

    @task(2)
    def session(self):
        self.client.get("/api/auth/session", headers=self.headers, timeout=5, allow_redirects=False)

    @task(2)
    def list_algos(self):
        self.client.get("/api/algos", headers=self.headers, timeout=5, allow_redirects=False)

    @task(1)
    def saved_backtests(self):
        self.client.get("/api/backtests/saved", headers=self.headers, timeout=5, allow_redirects=False)
