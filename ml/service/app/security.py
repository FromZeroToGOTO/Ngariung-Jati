"""Pemeriksaan API key antarlayanan (header X-API-Key)."""

import secrets

from fastapi import Depends, HTTPException, Security, status
from fastapi.security import APIKeyHeader

from .config import Settings, get_settings

api_key_header = APIKeyHeader(
    name="X-API-Key",
    auto_error=False,
    description="Kunci antarlayanan; nilainya sama dengan AI_SERVICE_API_KEY.",
)


def require_api_key(key: str | None = Security(api_key_header),
                    settings: Settings = Depends(get_settings)) -> None:
    # Kunci belum diatur di layanan: tolak semua request (lebih aman daripada terbuka tanpa sengaja)
    if not settings.ai_service_api_key:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE,
                            "AI_SERVICE_API_KEY belum dikonfigurasi di layanan AI")
    if not key or not secrets.compare_digest(key, settings.ai_service_api_key):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "API key tidak valid")
