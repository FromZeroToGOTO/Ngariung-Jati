"""APIRouter asisten AI dan ringkasan survei. Di-mount oleh layanan FastAPI induk (Daffa):

    from sumping_ai.api.router import router as assistant_router, assistant_model_status
    app.include_router(assistant_router)
    # -> POST /ai/assistant/chat, POST /ai/survey/summary, GET /ai/assistant/health
    # GET /health milik layanan induk bisa mengisi model.assistant dengan assistant_model_status()

Kontrak: docs/kontrak-api.md bagian "Kontrak layanan AI". Semua endpoint memerlukan header `X-API-Key`
bernilai env `AI_SERVICE_API_KEY` (nilai yang sama dengan di api/.env backend).
"""

from __future__ import annotations

import hashlib
import secrets
import threading
from collections import OrderedDict
from functools import lru_cache
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Security, status
from fastapi.security import APIKeyHeader

from .. import __version__
from ..assistant.service import AssistantService, build_assistant, history_from_messages
from ..config import Settings, get_settings
from ..survey.weekly_summary import WeeklySummarizer, survey_frame
from .schemas import (ChatRequest, ChatResponse, ErrorResponse, HealthResponse, SurveySummaryRequest,
                      SurveySummaryResponse, Tindakan)

api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False,
                              description="Kunci antarlayanan; nilainya sama dengan env AI_SERVICE_API_KEY.")
CONTRACT_SUMMARY_FIELDS = ("ringkasan", "poin_positif", "poin_perbaikan", "model_versi")


def settings_dep() -> Settings:
    return get_settings()


def require_api_key(key: Optional[str] = Security(api_key_header), settings: Settings = Depends(settings_dep)) -> None:
    if not settings.ai_api_key:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "AI_SERVICE_API_KEY belum dikonfigurasi di layanan AI")
    if not key or not secrets.compare_digest(key.encode("utf-8"), settings.ai_api_key.encode("utf-8")):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "API key tidak valid")


@lru_cache(maxsize=1)
def get_assistant_service() -> AssistantService:
    return build_assistant()


class SurveySummaryService:
    """Ringkasan dari data survei yang dikirim backend. Hasil untuk request yang sama disimpan di memori,
    jadi dashboard yang dimuat ulang tidak memanggil LLM lagi."""

    def __init__(self, llm=None, cache_size: int = 64):
        self.summarizer = WeeklySummarizer(llm)
        self.cache_size = cache_size
        self._cache: OrderedDict[str, dict] = OrderedDict()
        self._lock = threading.Lock()

    def summary(self, body: SurveySummaryRequest) -> dict:
        key = hashlib.sha256(body.model_dump_json().encode("utf-8")).hexdigest()
        with self._lock:
            if key in self._cache:
                self._cache.move_to_end(key)
                return self._cache[key]
        result = self.summarizer.summarize(survey_frame([item.model_dump() for item in body.survei]),
                                           body.dari, body.sampai)
        with self._lock:
            self._cache[key] = result
            while len(self._cache) > self.cache_size:
                self._cache.popitem(last=False)
        return result


@lru_cache(maxsize=1)
def get_survey_service() -> SurveySummaryService:
    return SurveySummaryService(get_assistant_service().llm)


def _health(settings: Settings, service: AssistantService) -> HealthResponse:
    chunks = service.retriever.index.count()
    live = service.toolbox.live
    reachable = live.reachable()
    provider = service.llm.provider_name
    key_set = {"gemini": bool(settings.gemini_api_key), "groq": bool(settings.groq_api_key)}.get(provider, True)
    healthy = chunks > 0 and reachable and key_set
    menu = None
    if service.menu_source is not None:
        snapshot = service.menu_source.current()
        menu = {"mode": service.menu_source.mode, "sumber": snapshot.source,
                "jumlah_menu": len(snapshot.catalog.items), "pajak_persen": snapshot.pajak_persen}
    return HealthResponse(
        status="ok" if healthy else "degraded",
        app_name=settings.app_name,
        version=__version__,
        llm={"provider": provider, "model": service.llm.model_name,
             "fallback": service.llm.fallback.name if service.llm.fallback else None, "api_key_set": key_set},
        kb={"indexed": chunks > 0, "chunks": chunks, "embed_model": service.llm.embed_model_name},
        live_status={"mode": live.mode, "reachable": reachable},
        intent={"mode": service.intent_router.mode, "url_set": bool(settings.intent_url)},
        menu=menu,
    )


def assistant_model_status(settings: Optional[Settings] = None, service: Optional[AssistantService] = None) -> str:
    """Nilai `model.assistant` untuk `GET /health` layanan induk: 'siap' atau 'terbatas' (tetap menjawab, tetapi
    sebagian komponen mati, mis. backend live-status tidak terjangkau atau API key LLM kosong)."""
    report = _health(settings or get_settings(), service or get_assistant_service())
    return "siap" if report.status == "ok" else "terbatas"


AUTH_ERRORS = {401: {"model": ErrorResponse, "description": "X-API-Key tidak ada atau salah"},
               503: {"model": ErrorResponse, "description": "AI_SERVICE_API_KEY belum dikonfigurasi"}}

router = APIRouter(prefix="/ai", dependencies=[Depends(require_api_key)], responses=AUTH_ERRORS)


@router.post("/assistant/chat", response_model=ChatResponse, tags=["Asisten AI"],
             summary="Tanya Asisten Sumping.ai",
             description=("Menjawab pertanyaan pelanggan dari menu dan info restoran (RAG) serta status real-time backend "
                          "(meja, antrean, menu habis, jam buka hari ini, booking hari ini). `riwayat` dan `konteks` "
                          "dikirim backend; layanan ini tidak menyimpan obrolan. Pertanyaan di luar topik, prompt "
                          "injection, dan permintaan data pribadi ditolak dengan jawaban sopan. Untuk input yang valid "
                          "endpoint selalu membalas 200: bila LLM atau backend bermasalah, jawabannya berupa templat yang "
                          "mengarahkan ke staf/WhatsApp (`model_versi: templat`). Asisten hanya menjawab, tidak bertindak."))
def assistant_chat(body: ChatRequest, service: AssistantService = Depends(get_assistant_service)) -> ChatResponse:
    history = history_from_messages(message.model_dump() for message in body.riwayat)
    context = body.konteks.model_dump(exclude_none=True) if body.konteks else None
    response = service.chat(body.pesan, history=history, context=context, now=body.waktu)
    return ChatResponse(jawaban=response.answer,
                        tindakan=[Tindakan(label=a.label, link=a.link) for a in response.actions],
                        model_versi=response.model_version)


@router.post("/survey/summary", response_model=SurveySummaryResponse, tags=["Ringkasan survei"],
             summary="Ringkasan survei mingguan",
             description=("Backend mengirim survei periode `dari`..`sampai` (maks. 500). Statistik dihitung pandas; "
                          "`poin_perbaikan` berisi paling banyak tiga keluhan teratas hasil klasifikasi beserta saran, "
                          "`poin_positif` berisi hal yang paling sering dipuji. LLM hanya menulis paragraf `ringkasan` "
                          "80-150 kata yang divalidasi agar tidak memuat angka atau keluhan di luar data. Periode tanpa "
                          "data mengembalikan \"Belum ada data survei untuk minggu ini\"."))
def survey_summary(body: SurveySummaryRequest,
                   service: SurveySummaryService = Depends(get_survey_service)) -> SurveySummaryResponse:
    result = service.summary(body)
    return SurveySummaryResponse(**{key: result[key] for key in CONTRACT_SUMMARY_FIELDS})


@router.get("/assistant/health", response_model=HealthResponse, tags=["Kesehatan"],
            summary="Status komponen asisten",
            description="Status provider LLM, index knowledge base, mode live status, dan intent. Tidak memanggil LLM.")
def assistant_health(settings: Settings = Depends(settings_dep),
                     service: AssistantService = Depends(get_assistant_service)) -> HealthResponse:
    return _health(settings, service)
