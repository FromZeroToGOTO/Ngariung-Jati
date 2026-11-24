"""Pengaturan layanan, dibaca dari file .env (tidak di-commit) atau environment variable."""

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = "Sumping.ai — Layanan AI"
    # Kunci yang wajib dikirim backend di header X-API-Key. Nilainya sama dengan AI_SERVICE_API_KEY di api/.env
    ai_service_api_key: str = ""
    log_level: str = "INFO"


@lru_cache
def get_settings() -> Settings:
    return Settings()
