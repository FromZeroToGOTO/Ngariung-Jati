"""Aplikasi FastAPI mandiri untuk menguji bagian Roy tanpa layanan induk Daffa.

    uvicorn sumping_ai.api.app:app --reload --port 8001

Swagger: http://127.0.0.1:8001/docs  (klik Authorize, isi nilai AI_API_KEY)
"""

from __future__ import annotations

import logging

from fastapi import FastAPI

from .. import __version__
from ..config import get_settings
from .router import router


def create_app() -> FastAPI:
    settings = get_settings()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    app = FastAPI(
        title=f"{settings.app_name} - Layanan AI bagian Roy",
        version=__version__,
        description=("Asisten AI berbasis RAG + status real-time dan ringkasan survei mingguan untuk Warung "
                     "Pengkolan Jati Cabang 2. Router ini dirancang untuk di-mount ke layanan FastAPI induk; "
                     "aplikasi ini hanya untuk pengujian mandiri. Semua endpoint memerlukan header `X-API-Key`."),
    )
    app.include_router(router)

    @app.get("/", include_in_schema=False)
    def root() -> dict:
        return {"app": settings.app_name, "docs": "/docs", "health": "/ai/roy/health"}

    return app


app = create_app()
