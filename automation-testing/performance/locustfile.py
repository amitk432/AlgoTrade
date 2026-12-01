import os

from locust import HttpUser, between, task


class DeltaResearchUser(HttpUser):
    wait_time = between(0.5, 2.0)

    def on_start(self):
        token = os.getenv("TEST_OPERATOR_TOKEN", "test-operator-token")
        self.headers = {"Authorization": f"Bearer {token}"}

    @task(3)
    def health(self):
        self.client.get("/health")

    @task(2)
    def completeness(self):
        self.client.get("/api/backtests/completeness", headers=self.headers)

    @task(2)
    def list_algos(self):
        self.client.get("/api/algos", headers=self.headers)

    @task(1)
    def list_journal(self):
        self.client.get("/api/journal", headers=self.headers)
