"""Aplikasi FastAPI mandiri untuk menguji asisten dan ringkasan survei tanpa layanan induk.

    uvicorn sumping_ai.api.app:app --reload --port 8001

Port 8001 sama dengan AI_SERVICE_URL bawaan backend (api/.env.example), jadi backend lokal bisa langsung
memanggil aplikasi ini. Swagger: http://127.0.0.1:8001/docs (klik Authorize, isi nilai AI_SERVICE_API_KEY).
"""

from __future__ import annotations

import logging

from fastapi import FastAPI

from .. import __version__
from ..config import get_settings
from .router import assistant_model_status, router
from .schemas import ServiceHealthResponse


def create_app() -> FastAPI:
    settings = get_settings()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    app = FastAPI(
        title=f"{settings.app_name} - Asisten AI dan ringkasan survei",
        version=__version__,
        description=("Asisten AI berbasis RAG + status real-time dan ringkasan survei mingguan untuk Warung "
                     "Pengkolan Jati Cabang 2, sesuai docs/kontrak-api.md. Router ini dirancang untuk di-mount ke "
                     "layanan FastAPI induk; aplikasi ini untuk pengujian mandiri. Endpoint /ai/... memerlukan "
                     "header `X-API-Key`."),
    )
    app.include_router(router)

    @app.get("/health", response_model=ServiceHealthResponse, tags=["Kesehatan"],
             summary="Health check (bentuk kontrak)",
             description="Bentuk sama dengan `GET /health` di kontrak; hanya melaporkan model milik aplikasi ini.")
    def health() -> ServiceHealthResponse:
        return ServiceHealthResponse(status="ok", model={"assistant": assistant_model_status(),
                                                         "survey_summary": "siap"})

    @app.get("/", include_in_schema=False)
    def root() -> dict:
        return {"app": settings.app_name, "docs": "/docs", "health": "/health"}

    return app


app = create_app()
