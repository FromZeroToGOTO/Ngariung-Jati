"""Pengaturan test: kunci dan mode mock diset SEBELUM aplikasi di-import, jadi test tidak butuh internet."""

import os

os.environ["AI_SERVICE_API_KEY"] = "kunci-test"
os.environ["LLM_PROVIDER"] = "mock"
os.environ["LLM_FALLBACK_PROVIDER"] = ""
os.environ["LIVE_STATUS_MODE"] = "mock"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402

KUNCI = {"X-API-Key": "kunci-test"}


@pytest.fixture(scope="session")
def client():
    return TestClient(app)
