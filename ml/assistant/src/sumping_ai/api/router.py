"""APIRouter bagian Roy. Di-mount oleh layanan FastAPI Daffa:

    from sumping_ai.api.router import router as roy_router
    app.include_router(roy_router)          # -> /ai/assistant/chat, /ai/survey/summary, /ai/roy/health

Semua endpoint memerlukan header `X-API-Key` yang sama dengan env `AI_API_KEY`.
"""

from __future__ import annotations

import secrets
import threading
from datetime import date
from functools import lru_cache
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Security, status
from fastapi.security import APIKeyHeader

from .. import __version__
from ..assistant.service import AssistantService, build_assistant
from ..config import Settings, get_settings
from ..survey.weekly_summary import EMPTY_MESSAGE, WeeklySummarizer, load_survey
from .schemas import ChatRequest, ChatResponse, ErrorResponse, HealthResponse, SurveySummaryResponse

api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False,
                              description="Kunci antarlayanan; nilainya sama dengan env AI_API_KEY.")


def settings_dep() -> Settings:
    return get_settings()


def require_api_key(key: Optional[str] = Security(api_key_header), settings: Settings = Depends(settings_dep)) -> None:
    if not settings.ai_api_key:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "AI_API_KEY belum dikonfigurasi di layanan AI")
    if not key or not secrets.compare_digest(key.encode("utf-8"), settings.ai_api_key.encode("utf-8")):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "X-API-Key tidak ada atau tidak valid")


@lru_cache(maxsize=1)
def get_assistant_service() -> AssistantService:
    return build_assistant()


class SurveySummaryService:
    """Membaca CSV hasil klasifikasi dan menyimpan ringkasan per minggu selama file tidak berubah."""

    def __init__(self, settings: Settings, llm=None):
        self.settings = settings
        self.summarizer = WeeklySummarizer(llm)
        self._cache: dict[tuple[str, float], dict] = {}
        self._lock = threading.Lock()

    def data_file_found(self) -> bool:
        return self.settings.survey_results_path.exists()

    def summary(self, week_start: date) -> dict:
        path = self.settings.survey_results_path
        if not path.exists():
            end = date.fromordinal(week_start.toordinal() + 6)
            return {"week_start": week_start.isoformat(), "week_end": end.isoformat(), "total": 0, "avg_rating": None,
                    "sentiment_share": {}, "top_complaints": [], "summary_text": EMPTY_MESSAGE, "actions": [],
                    "changes": None, "generated_by": "none"}
        key = (week_start.isoformat(), path.stat().st_mtime)
        with self._lock:
            if key not in self._cache:
                self._cache = {k: v for k, v in self._cache.items() if k[1] == key[1]}  # buang cache file lama
                self._cache[key] = self.summarizer.summarize(load_survey(path), week_start)
            return self._cache[key]


@lru_cache(maxsize=1)
def get_survey_service() -> SurveySummaryService:
    return SurveySummaryService(get_settings(), get_assistant_service().llm)


AUTH_ERRORS = {401: {"model": ErrorResponse, "description": "X-API-Key tidak ada atau salah"},
               503: {"model": ErrorResponse, "description": "AI_API_KEY belum dikonfigurasi"}}

router = APIRouter(prefix="/ai", dependencies=[Depends(require_api_key)], responses=AUTH_ERRORS)


@router.post("/assistant/chat", response_model=ChatResponse, tags=["Asisten AI (Roy)"],
             summary="Tanya Asisten Sumping.ai",
             description=("Menjawab pertanyaan pelanggan dari menu dan info restoran (RAG) serta status real-time "
                          "backend (meja, antrean, menu habis). Pertanyaan di luar topik, prompt injection, dan "
                          "permintaan data pribadi ditolak dengan `refused=true`. Endpoint ini selalu membalas 200 "
                          "untuk input yang valid: bila LLM atau backend bermasalah, jawabannya berupa templat yang "
                          "mengarahkan ke staf/WhatsApp."))
def assistant_chat(body: ChatRequest, service: AssistantService = Depends(get_assistant_service)) -> ChatResponse:
    response = service.chat(body.message, body.session_id, body.table_id)
    return ChatResponse(**response.model_dump())


@router.get("/survey/summary", response_model=SurveySummaryResponse, tags=["Ringkasan survei (Roy)"],
            summary="Ringkasan survei mingguan",
            description=("Statistik dihitung dari CSV hasil klasifikasi survei (model Daffa); LLM hanya menulis "
                         "narasi 80-150 kata dan tiga saran, yang divalidasi agar tidak memuat angka atau keluhan di "
                         "luar data. Minggu tanpa data mengembalikan `total=0` dan pesan \"Belum ada data survei "
                         "untuk minggu ini\"."))
def survey_summary(
    week_start: date = Query(description="Hari pertama minggu, format YYYY-MM-DD. Rentang = 7 hari.",
                             examples=["2026-12-07"]),
    service: SurveySummaryService = Depends(get_survey_service),
) -> SurveySummaryResponse:
    try:
        return SurveySummaryResponse(**service.summary(week_start))
    except ValueError as exc:  # format CSV survei tidak sesuai kontrak
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, f"Data survei tidak valid: {exc}") from exc


@router.get("/roy/health", response_model=HealthResponse, tags=["Kesehatan (Roy)"],
            summary="Status komponen bagian Roy",
            description="Status provider LLM, index knowledge base, mode live status, dan intent. Tidak memanggil LLM.")
def roy_health(settings: Settings = Depends(settings_dep),
               service: AssistantService = Depends(get_assistant_service),
               survey: SurveySummaryService = Depends(get_survey_service)) -> HealthResponse:
    chunks = service.retriever.index.count()
    live = service.toolbox.live
    reachable = live.reachable()
    provider = service.llm.provider_name
    key_set = {"gemini": bool(settings.gemini_api_key), "groq": bool(settings.groq_api_key)}.get(provider, True)
    healthy = chunks > 0 and reachable and key_set
    return HealthResponse(
        status="ok" if healthy else "degraded",
        app_name=settings.app_name,
        version=__version__,
        llm={"provider": provider, "model": service.llm.model_name,
             "fallback": service.llm.fallback.name if service.llm.fallback else None, "api_key_set": key_set},
        kb={"indexed": chunks > 0, "chunks": chunks, "embed_model": service.llm.embed_model_name},
        live_status={"mode": live.mode, "reachable": reachable},
        intent={"mode": service.intent_router.mode, "url_set": bool(settings.intent_url)},
        survey={"data_file_found": survey.data_file_found()},
    )
