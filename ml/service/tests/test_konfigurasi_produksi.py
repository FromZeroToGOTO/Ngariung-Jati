"""Konfigurasi layanan AI di server (temuan K1, 30 Nov 2026). Tanpa jaringan.

Dulu docker-compose.prod.yml tidak meneruskan GEMINI_MODEL dan GEMINI_EMBED_MODEL. Dengan GEMINI_API_KEY terisi, klien
LLM gagal dibangun, sehingga survei, intent, ringkasan, dan asisten menjawab 500 sementara /health tetap "ok", dan
backend diam-diam selalu memakai cadangan. File .env di laptop pengembang menutupi masalah ini.

Tes di sini membaca env layanan `ml` langsung dari compose produksi (dengan rahasia palsu), jadi CI gagal bila
konfigurasi produksi kembali tidak lengkap. Tes endpoint memastikan salah konfigurasi dijawab 503 dan terlihat di
/health, bukan 500 yang diam.
"""

import re
from pathlib import Path

import pytest
import yaml

from sumping_ai.config import load_settings
from sumping_ai.llm.client import get_llm_client, periksa_konfigurasi_llm

from .conftest import KUNCI

ROOT = Path(__file__).resolve().parents[3]
COMPOSE = ROOT / "docker-compose.prod.yml"
CONTOH_ENV = ROOT / ".env.production.example"
# ${VAR}, ${VAR:-bawaan} (bawaan bila VAR kosong/tidak ada), ${VAR-bawaan} (bawaan hanya bila VAR tidak ada)
VARIABEL = re.compile(r"\$\{(\w+)(?:(:?-)([^}]*))?\}")
# Isian .env.production di server: hanya rahasia; selebihnya memakai bawaan di compose
RAHASIA = {"AI_SERVICE_API_KEY": "a" * 32, "INTERNAL_API_KEY": "b" * 32, "GROQ_API_KEY": "gsk_uji",
           "GEMINI_API_KEY": "gemini_uji"}


def layanan_ml() -> dict:
    return yaml.safe_load(COMPOSE.read_text(encoding="utf-8"))["services"]["ml"]


def _ganti(m: re.Match, isian: dict[str, str]) -> str:
    nama, jenis, bawaan = m.group(1), m.group(2), m.group(3) or ""
    if jenis == "-":
        return isian[nama] if nama in isian else bawaan
    return isian.get(nama) or bawaan


def env_layanan_ml(isian: dict[str, str]) -> dict[str, str]:
    """Environment container `ml` seperti hasil docker compose."""
    return {kunci: VARIABEL.sub(lambda m: _ganti(m, isian), str(nilai))
            for kunci, nilai in layanan_ml()["environment"].items()}


def pengaturan_server(isian: dict[str, str], tmp_path: Path):
    # SUMPING_AI_HOME ke folder sementara supaya cache LLM tidak ditulis ke repo
    return load_settings({**env_layanan_ml(isian), "SUMPING_AI_HOME": str(tmp_path)})


# ------------------------------------------------------------------ compose produksi

def test_compose_produksi_lengkap_untuk_semua_fitur_llm(tmp_path):
    settings = pengaturan_server(RAHASIA, tmp_path)
    assert periksa_konfigurasi_llm(settings) == {}
    klien = get_llm_client(settings)
    assert klien.provider_name == "groq"
    assert klien.fallback is not None and klien.fallback.name == "gemini", "cadangan Gemini aktif"
    assert klien.embedder.name == "gemini"
    # Ambang retrieval 0,66 dikalibrasi untuk model ini (ml/assistant/DECISIONS.md no. 13)
    assert klien.embed_model_name == "gemini-embedding-2" and settings.effective_min_score == 0.66


def test_compose_tanpa_kunci_gemini_dilaporkan_bukan_diam_diam(tmp_path):
    settings = pengaturan_server({**RAHASIA, "GEMINI_API_KEY": ""}, tmp_path)
    masalah = periksa_konfigurasi_llm(settings)
    assert masalah["llm_cadangan"] == "GEMINI_API_KEY belum diisi"
    assert "embedding" in masalah, "embedding jatuh ke tiruan: pencarian asisten jauh dari yang dievaluasi"
    assert get_llm_client(settings).provider_name == "groq", "LLM utama tetap jalan"


def test_variabel_compose_tanpa_bawaan_tercantum_di_contoh_env():
    contoh = {baris.split("=", 1)[0].strip() for baris in CONTOH_ENV.read_text(encoding="utf-8").splitlines()
              if "=" in baris and not baris.lstrip().startswith("#")}
    tanpa_bawaan = {m.group(1) for nilai in layanan_ml()["environment"].values()
                    for m in VARIABEL.finditer(str(nilai)) if m.group(2) is None}
    assert tanpa_bawaan <= contoh
    assert {"GEMINI_API_KEY", "GEMINI_MODEL", "GEMINI_EMBED_MODEL"} <= contoh


def test_asisten_memakai_intent_daffa_dan_bisa_dimatikan(tmp_path):
    settings = pengaturan_server(RAHASIA, tmp_path)
    # Layanan yang sama (port Dockerfile) dengan kunci yang sama; batas 2 detik sesuai kontrak no. 9
    assert settings.intent_url == "http://localhost:8001/ai/intent" and settings.intent_timeout_seconds == 2
    assert settings.ai_api_key == RAHASIA["AI_SERVICE_API_KEY"]
    assert pengaturan_server({**RAHASIA, "INTENT_URL": ""}, tmp_path).intent_url in ("", None)


# ------------------------------------------------------------------ endpoint saat konfigurasi salah

@pytest.fixture
def ganti_env(monkeypatch):
    """Ubah env LLM untuk satu tes. Cache pengaturan dan klien dibersihkan sebelum dan sesudahnya, jadi tes lain
    tetap memakai mode mock dari conftest."""
    from sumping_ai.api.router import get_assistant_service, get_survey_service
    from sumping_ai.config import get_settings

    from app import survei_llm

    def bersihkan():
        get_settings.cache_clear()
        survei_llm.klien_llm.cache_clear()
        get_assistant_service.cache_clear()
        get_survey_service.cache_clear()

    def atur(**env):
        for kunci, nilai in env.items():
            monkeypatch.setenv(kunci, nilai)
        bersihkan()

    yield atur
    monkeypatch.undo()
    bersihkan()


def test_llm_utama_salah_konfigurasi_503_dan_terlihat_di_health(client, ganti_env):
    ganti_env(LLM_PROVIDER="groq", GROQ_MODEL="openai/gpt-oss-120b", GROQ_API_KEY="")
    permintaan = {
        "/ai/survey/analyze": {"survey_id": 15, "rating": 4, "komentar": "Enak, tapi nunggunya lama"},
        "/ai/intent": {"text": "Bakakak berapa?"},
    }
    for path, body in permintaan.items():
        r = client.post(path, json=body, headers=KUNCI)
        assert r.status_code == 503, path  # dulu 500 tanpa penyebab
        assert r.json() == {"detail": "Layanan AI belum dikonfigurasi lengkap: GROQ_API_KEY belum diisi"}

    r = client.get("/health")
    assert r.status_code == 200, "health check container tetap hidup"
    body = r.json()
    assert body["status"] == "terbatas"
    assert body["masalah_konfigurasi"]["llm_utama"] == "GROQ_API_KEY belum diisi"
    assert body["model"]["survey"] == body["model"]["intent"] == body["model"]["assistant"] == "konfigurasi_salah"


def test_k1_embedding_salah_tidak_mematikan_survei_intent_dan_asisten(client, ganti_env):
    # Persis compose produksi sebelum 30 Nov: kunci Gemini ada, model Gemini tidak diteruskan
    ganti_env(LLM_PROVIDER="groq", GROQ_MODEL="openai/gpt-oss-120b", GROQ_API_KEY="gsk_uji",
              LLM_FALLBACK_PROVIDER="gemini", GEMINI_API_KEY="gemini_uji", GEMINI_MODEL="", GEMINI_EMBED_MODEL="")
    from app import survei_llm

    assert survei_llm.klien_llm().provider_name == "groq"  # dulu: ConfigError -> semua endpoint LLM 500

    body = client.get("/health").json()
    assert body["status"] == "terbatas"
    assert body["masalah_konfigurasi"] == {"llm_cadangan": "GEMINI_MODEL belum diisi",
                                           "embedding": "GEMINI_EMBED_MODEL belum diisi"}
    assert body["model"]["survey"] == body["model"]["intent"] == "siap"
    # Asisten tetap bisa dibangun: index tanpa embedding, pencarian leksikal saja
    assert body["model"]["assistant"] == "terbatas"
