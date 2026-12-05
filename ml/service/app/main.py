"""Layanan AI Sumping.ai (FastAPI).

Satu aplikasi yang menyatukan semua endpoint AI (/ai/...). Hanya backend (api/) yang memanggil layanan ini.
Kontrak: docs/kontrak-api.md bagian "Kontrak layanan AI".
"""

import logging
from pathlib import Path

from dotenv import load_dotenv
from fastapi import APIRouter, Depends, FastAPI, Request
from fastapi.responses import JSONResponse

# Muat ml/service/.env ke environment SEBELUM modul lain dibaca, supaya package asisten Roy
# (sumping_ai) memakai AI_SERVICE_API_KEY dan pengaturan LLM yang sama dengan layanan ini.
load_dotenv(Path(__file__).resolve().parents[1] / ".env", override=False)

from .config import get_settings
from .logging_mw import log_latensi
from . import survei_llm
from .routers import prediktif, survei_intent
from .security import require_api_key

settings = get_settings()
# Logger sendiri agar log tetap muncul walau uvicorn sudah mengatur logging bawaannya
_logger = logging.getLogger("sumping.ai")
if not _logger.handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s", "%H:%M:%S"))
    _logger.addHandler(_handler)
_logger.setLevel(settings.log_level)
_logger.propagate = False

app = FastAPI(
    title=settings.app_name,
    version="0.1.0",
    description=("Endpoint AI untuk backend Sumping.ai. Klik **Authorize** lalu isi API key, "
                 "kemudian coba setiap endpoint dengan tombol **Try it out**."),
)
app.middleware("http")(log_latensi)

# Semua endpoint /ai/... wajib membawa X-API-Key
ai = APIRouter(prefix="/ai", dependencies=[Depends(require_api_key)])


# ---- Asisten AI dan ringkasan survei milik Roy (package sumping_ai di ml/assistant) ----
# Dipasang bila package-nya sudah di-install (pip install -e ../assistant). Bila belum, layanan tetap jalan
# tanpa dua endpoint itu, dan /health melaporkan "belum_terpasang".
try:
    from sumping_ai.api.router import assistant_model_status, router as asisten_router
except Exception as exc:  # package belum di-install atau gagal dimuat
    asisten_router, assistant_model_status = None, None
    import sys as _sys
    # Dicantumkan di /health agar mudah ketahuan bila server dijalankan dengan Python di luar .venv
    _ASISTEN_ERROR = f"{type(exc).__name__}: {exc} (python: {_sys.executable})"
    _logger.warning("Asisten Roy belum terpasang (%s). Jalankan: pip install -e ../assistant", exc)


_ASISTEN_ERROR = globals().get("_ASISTEN_ERROR")

# ---- Konfigurasi LLM (temuan K1, 30 Nov 2026) ----
# Dulu satu nilai env yang kurang (mis. GEMINI_EMBED_MODEL) membuat semua endpoint LLM menjawab 500 sementara
# /health tetap "ok", jadi backend diam-diam selalu memakai cadangan. Sekarang salah konfigurasi dijawab 503 beserta
# penyebabnya dan dilaporkan di /health. Tanpa package asisten tidak ada fitur LLM yang perlu diperiksa.
try:
    from sumping_ai.config import ConfigError
    from sumping_ai.llm import periksa_konfigurasi_llm
except Exception:  # noqa: BLE001 - package asisten belum terpasang
    ConfigError, periksa_konfigurasi_llm = None, None

if ConfigError is not None:

    @app.exception_handler(ConfigError)
    async def _konfigurasi_belum_lengkap(_request: Request, exc: Exception) -> JSONResponse:
        _logger.error("konfigurasi layanan AI belum lengkap: %s", exc)
        return JSONResponse(status_code=503, content={"detail": f"Layanan AI belum dikonfigurasi lengkap: {exc}"})


def _masalah_konfigurasi() -> dict[str, str]:
    """Masalah per komponen (llm_utama, llm_cadangan, embedding), atau `konfigurasi` bila env-nya sendiri tidak sah.
    Hanya membangun klien, tidak memanggil LLM."""
    if periksa_konfigurasi_llm is None:
        return {}
    try:
        return periksa_konfigurasi_llm()
    except Exception as exc:  # noqa: BLE001 - mis. LLM_PROVIDER tidak dikenal: pengaturannya sendiri gagal dibaca
        return {"konfigurasi": str(exc)}


def _status_llm(masalah: dict[str, str]) -> str:
    """Nilai model.survey dan model.intent: siap (LLM), konfigurasi_salah (endpoint menjawab 503), atau dummy (mock)."""
    if "konfigurasi" in masalah or "llm_utama" in masalah:
        return "konfigurasi_salah"
    return "siap" if survei_llm.mode_llm_aktif() else "dummy"


def _status_asisten() -> str:
    if assistant_model_status is None:
        return "belum_terpasang"
    try:
        return assistant_model_status()
    except Exception as exc:  # noqa: BLE001 - health check tidak boleh ikut error
        if ConfigError is not None and isinstance(exc, ConfigError):
            return "konfigurasi_salah"  # penyebabnya tercantum di masalah_konfigurasi
        _logger.exception("Gagal mengecek status asisten")
        return "error"


@app.get("/health", tags=["Kesehatan"], summary="Cek layanan hidup dan status tiap model (tanpa API key)")
def health():
    # Selalu 200 (dipakai healthcheck container); masalah konfigurasi dilaporkan di isi jawaban
    masalah = _masalah_konfigurasi()
    llm = _status_llm(masalah)

    # Status bundle model dari implementasi Data Science Rayhan
    wait_status = "rayhan-wait-v1" if prediktif.WAIT_BUNDLE is not None else "cadangan-rumus"
    crowd_status = "rayhan-crowd-v1" if prediktif.CROWD_BUNDLE is not None else "cadangan-riwayat"

    return {
        "status": "terbatas" if masalah else "ok",
        "model": {
            "wait_time": wait_status,
            "recommend": "dummy",
            "assistant": _status_asisten(),
            "survey": llm,
            "survey_summary": "siap" if asisten_router else "belum_terpasang",
            "intent": llm,
            "crowd_forecast": crowd_status,
            "simulate": prediktif.simulasi_api.VERSI,
        },
        **({"masalah_konfigurasi": masalah} if masalah else {}),
        **({"catatan": _ASISTEN_ERROR} if _ASISTEN_ERROR else {}),
    }


ai.include_router(prediktif.router)
ai.include_router(survei_intent.router)
app.include_router(ai)
if asisten_router is not None:
    # Router Roy sudah ber-prefix /ai dan sudah memeriksa X-API-Key sendiri
    app.include_router(asisten_router)
