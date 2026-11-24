import importlib
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from sumping_ai.api.app import create_app
from sumping_ai.integration import check_live_status, preview_live_status, render_checks, smoke_ai_service
from tests.conftest import make_settings


def backend(handler) -> httpx.Client:
    return httpx.Client(transport=httpx.MockTransport(handler))


@pytest.fixture
def payload(settings):
    return json.loads((settings.fixtures_dir / "live_status.json").read_text(encoding="utf-8"))


def test_live_status_matching_contract_passes(payload):
    seen = {}

    def handler(request):
        seen["url"], seen["key"] = str(request.url), request.headers.get("X-API-Key")
        return httpx.Response(200, json=payload)

    checks = check_live_status("http://backend.test", "/api/v1/internal/live-status", "rahasia", client=backend(handler))
    assert all(c.ok for c in checks), render_checks("x", checks)
    assert seen == {"url": "http://backend.test/api/v1/internal/live-status", "key": "rahasia"}
    assert "meja 3/27 kosong" in render_checks("x", checks)
    assert "Meja kosong: 3 dari 27" in preview_live_status(payload)


@pytest.mark.parametrize("response, expected", [
    (httpx.Response(404, json={"status": "fail"}), "endpoint belum dibuat"),
    (httpx.Response(401, json={"status": "fail", "message": "API key tidak valid"}), "kunci berbeda"),
    (httpx.Response(500, json={"status": "error"}), "backend menjawab 500"),
    (httpx.Response(200, json={"status": "success", "data": {"meja": {"total": 27}}}), "field bermasalah"),
])
def test_live_status_failures_are_specific(response, expected):
    checks = check_live_status("http://backend.test", "/api/v1/internal/live-status", "k",
                               client=backend(lambda request: response))
    assert not all(c.ok for c in checks) and expected in render_checks("x", checks)


def test_live_status_unreachable_and_missing_key():
    def down(request):
        raise httpx.ConnectError("mati")

    checks = check_live_status("http://backend.test", "/api/v1/internal/live-status", "", client=backend(down))
    text = render_checks("x", checks)
    assert "INTERNAL_API_KEY terisi" in text and "tidak bisa dihubungi" in text


def test_partial_payload_warns_but_passes_shape(payload):
    del payload["data"]["restoran"]
    checks = check_live_status("http://b.test", "/p", "k", client=backend(lambda r: httpx.Response(200, json=payload)))
    by_name = {c.name: c for c in checks}
    assert by_name["bentuk data sesuai kontrak bagian J"].ok and not by_name["field opsional lengkap"].ok


def test_ai_service_smoke_against_standalone_app(monkeypatch, home, make_service):
    router_module = importlib.import_module("sumping_ai.api.router")
    monkeypatch.setattr("sumping_ai.api.app.get_settings", lambda: make_settings(home))
    monkeypatch.setattr(router_module, "get_settings", lambda: make_settings(home))
    app = create_app()
    service = make_service()
    app.dependency_overrides[router_module.settings_dep] = lambda: make_settings(home)
    app.dependency_overrides[router_module.get_assistant_service] = lambda: service
    app.dependency_overrides[router_module.get_survey_service] = lambda: router_module.SurveySummaryService(None)
    monkeypatch.setattr(router_module, "get_assistant_service", lambda: service)
    checks = smoke_ai_service(TestClient(app), "kunci-test")
    assert all(c.ok for c in checks), render_checks("x", checks)
    assert len(checks) == 5
    wrong_key = smoke_ai_service(TestClient(app), "salah")
    assert not next(c for c in wrong_key if c.name == "POST /ai/assistant/chat").ok


def test_non_json_answers_do_not_crash_the_smoke_check():
    client = httpx.Client(base_url="http://ai.test", transport=httpx.MockTransport(lambda r: httpx.Response(200, text="<html>")))
    checks = smoke_ai_service(client, "k")
    assert not all(c.ok for c in checks) and any(c.name == "POST /ai/assistant/chat" and not c.ok for c in checks)
