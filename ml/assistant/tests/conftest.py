"""Fixture bersama. Semua test berjalan tanpa jaringan: koneksi keluar selain loopback diblokir."""

import shutil
import socket
from pathlib import Path

import pytest

from sumping_ai.assistant.service import build_assistant
from sumping_ai.assistant.tools import LiveStatusClient
from sumping_ai.config import load_settings
from sumping_ai.kb.menu import MenuCatalog
from sumping_ai.llm.client import LLMClient, MockLLM

PROJECT_ROOT = Path(__file__).resolve().parents[1]
FIXTURES = Path(__file__).resolve().parent / "fixtures"
_LOCAL = {"127.0.0.1", "::1", "localhost"}


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    real_connect = socket.socket.connect
    real_getaddrinfo = socket.getaddrinfo

    def guarded_connect(self, address, *args, **kwargs):
        host = address[0] if isinstance(address, tuple) else address
        if host not in _LOCAL:
            raise RuntimeError(f"Test mencoba akses jaringan ke {address!r}")
        return real_connect(self, address, *args, **kwargs)

    def guarded_getaddrinfo(host, *args, **kwargs):
        if host not in _LOCAL and host is not None:
            raise RuntimeError(f"Test mencoba resolusi DNS untuk {host!r}")
        return real_getaddrinfo(host, *args, **kwargs)

    monkeypatch.setattr(socket.socket, "connect", guarded_connect)
    monkeypatch.setattr(socket, "getaddrinfo", guarded_getaddrinfo)


@pytest.fixture(scope="session")
def home(tmp_path_factory) -> Path:
    """Salinan data ke folder sementara, supaya storage/ dan cache/ test tidak menyentuh repo."""
    root = tmp_path_factory.mktemp("assistant_home")
    (root / "data").mkdir()
    for name in ("menu.csv", "menu_descriptions.csv", "restaurant_info.md"):
        shutil.copy(PROJECT_ROOT / "data" / name, root / "data" / name)
    shutil.copytree(PROJECT_ROOT / "data" / "fixtures", root / "data" / "fixtures")
    shutil.copytree(PROJECT_ROOT / "data" / "eval", root / "data" / "eval")
    shutil.copytree(PROJECT_ROOT / "config", root / "config")
    return root


def make_settings(home: Path, **env):
    base = {"SUMPING_AI_HOME": str(home), "LLM_PROVIDER": "mock", "LIVE_STATUS_MODE": "mock",
            "AI_SERVICE_API_KEY": "kunci-test", "LLM_CACHE_ENABLED": "false"}
    base.update({k: str(v) for k, v in env.items()})
    return load_settings(base)


@pytest.fixture(scope="session")
def settings(home):
    return make_settings(home)


@pytest.fixture(scope="session")
def catalog(settings) -> MenuCatalog:
    return MenuCatalog.load(settings.menu_path, settings.menu_descriptions_path)


@pytest.fixture
def make_service(home):
    """Pabrik AssistantService: `make_service(mock=MockLLM(...), fixture="live_status.json", ENV=...)`."""

    def factory(mock: MockLLM = None, fixture: str = "live_status.json", fallback: MockLLM = None, **env):
        cfg = make_settings(home, **env)
        mock = mock or MockLLM()
        llm = LLMClient(mock, fallback, embedder=MockLLM())
        live = LiveStatusClient("mock", fixtures_dir=cfg.fixtures_dir, fixture_name=fixture)
        service = build_assistant(cfg, llm=llm, live_client=live)
        service.mock = mock
        return service

    return factory


def answer_json(answer: str, sources=(), refused: bool = False, reason: str = "none") -> dict:
    """Keluaran LLM terstruktur untuk antrean MockLLM."""
    return {"answer": answer, "refused": refused, "refusal_reason": reason, "used_sources": list(sources)}
