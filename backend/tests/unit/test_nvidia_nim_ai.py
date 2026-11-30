from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.main import app
from app.services import delta_credentials, nvidia_nim


def test_nvidia_nim_model_list_and_fallback(monkeypatch):
    async def fake_list(api_key=None, *, refresh=False):
        return {
            "source": "live",
            "default_model": "nvidia/nemotron-3-ultra-550b-a55b",
            "models": [
                {
                    "id": "nvidia/nemotron-3-ultra-550b-a55b",
                    "label": "NVIDIA Nemotron 3 Ultra (550B MoE)",
                    "owned_by": "nvidia",
                    "category": "Flagship Reasoning",
                    "summary": "Flagship model",
                    "recommended": True,
                }
            ],
            "tutorial": nvidia_nim.NVIDIA_TUTORIAL,
        }

    monkeypatch.setattr("app.routes.ai_route.list_nim_models", fake_list)
    with TestClient(app) as client:
        resp = client.get("/api/ai/models", headers={"Authorization": "Bearer test-token"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["tutorial"]["catalog_url"] == "https://build.nvidia.com/models"
        assert body["models"][0]["id"] == "nvidia/nemotron-3-ultra-550b-a55b"


def test_operator_nim_save_verify_and_remove(tmp_path, monkeypatch):
    cred_path = tmp_path / "nvidia-nim-credentials"
    monkeypatch.setattr(nvidia_nim.settings, "nvidia_nim_credentials_path", cred_path)

    async def fake_verify(api_key: str, model: str | None = None):
        return api_key.strip(), nvidia_nim.mask_key(api_key.strip())

    monkeypatch.setattr("app.routes.profile_route.verify_nim_key", fake_verify)

    with TestClient(app) as client:
        put_resp = client.put(
            "/api/profile/nvidia-nim",
            headers={"Authorization": "Bearer test-token"},
            json={"api_key": "nvapi-unit-test-secret-9988", "model": "mistralai/mistral-large-4-1t-a52b"},
        )
        assert put_resp.status_code == 200
        data = put_resp.json()
        assert data["nvidia_nim_configured"] is True
        assert data["nvidia_nim_key_hint"] == "nvap••••9988"
        assert data["nvidia_nim_model"] == "mistralai/mistral-large-4-1t-a52b"

        model_only = client.put(
            "/api/profile/nvidia-nim",
            headers={"Authorization": "Bearer test-token"},
            json={"model": "moonshotai/kimi-k3.1-pro"},
        )
        assert model_only.status_code == 200
        assert model_only.json()["nvidia_nim_configured"] is True
        assert model_only.json()["nvidia_nim_model"] == "moonshotai/kimi-k3.1-pro"

        del_resp = client.delete("/api/profile/nvidia-nim", headers={"Authorization": "Bearer test-token"})
        assert del_resp.status_code == 200
        assert del_resp.json()["nvidia_nim_configured"] is False


def test_ai_advise_parses_reasoning_and_requires_key(tmp_path, monkeypatch):
    cred_path = tmp_path / "nvidia-nim-credentials"
    monkeypatch.setattr(nvidia_nim.settings, "nvidia_nim_credentials_path", cred_path)

    with TestClient(app) as client:
        missing = client.post(
            "/api/ai/advise",
            headers={"Authorization": "Bearer test-token"},
            json={"module": "manual_backtest", "context": {"has_result": False}},
        )
        assert missing.status_code == 400

    reasoning, parsed = nvidia_nim._extract_reasoning_and_json(
        '<think>Profit factor 1.8 is solid.</think>\n```json\n'
        '{"stance":"OPTIMIZE","verdict":"Solid Baseline Run","confidence":"High",'
        '"summary":"Current 1.8 PF run shows consistent gains with low drawdown.",'
        '"observations":["Win rate 61%"],"next_steps":["Test 200 pts SL"],'
        '"alternatives":["Try 22:00 IST entry"]}\n```'
    )
    assert reasoning == "Profit factor 1.8 is solid."
    assert parsed["stance"] == "OPTIMIZE"
    assert parsed["next_steps"] == ["Test 200 pts SL"]
    assert parsed["alternatives"] == ["Try 22:00 IST entry"]


def test_resolve_user_nim_credentials_decrypts():
    enc = delta_credentials.encrypt_secret("nvapi-user-secret-1234")
    user = SimpleNamespace(
        nvidia_nim_key_encrypted=enc,
        nvidia_nim_model="moonshotai/kimi-k3.1-pro",
    )
    key, model = nvidia_nim.resolve_user_nim_credentials(user)
    assert key == "nvapi-user-secret-1234"
    assert model == "moonshotai/kimi-k3.1-pro"
