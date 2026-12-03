"""Konfigurasi terpusat. Semua nilai dibaca dari environment (.env), tidak ada rahasia di kode."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, replace
from functools import lru_cache
from pathlib import Path
from typing import Mapping, Optional

PACKAGE_ROOT = Path(__file__).resolve().parent
# src/sumping_ai -> src -> ml/assistant. Bisa ditimpa dengan SUMPING_AI_HOME bila package
# dipasang non-editable (mis. di image Docker layanan Daffa).
DEFAULT_HOME = PACKAGE_ROOT.parents[1]

VALID_PROVIDERS = ("gemini", "groq", "mock")


class ConfigError(ValueError):
    """Konfigurasi tidak valid atau belum lengkap."""


def _bool(value: Optional[str], default: bool) -> bool:
    if value is None or value.strip() == "":
        return default
    return value.strip().lower() in ("1", "true", "yes", "on", "ya")


def _num(value: Optional[str], default, cast=float):
    if value is None or value.strip() == "":
        return default
    try:
        return cast(value)
    except ValueError as exc:
        raise ConfigError(f"Nilai angka tidak valid: {value!r}") from exc


@dataclass(frozen=True)
class Settings:
    app_name: str
    home: Path

    # LLM
    llm_provider: str
    llm_fallback_provider: str
    gemini_api_key: str
    gemini_model: str
    gemini_embed_model: str
    gemini_thinking_budget: Optional[int]
    groq_api_key: str
    groq_model: str
    groq_json_mode: str
    embed_provider: str
    llm_timeout_seconds: float
    llm_max_retries: int
    llm_retry_after_max_seconds: float
    llm_rpm: int
    llm_cache_enabled: bool
    llm_temperature: float

    # Backend (live status) dan intent Daffa. backend_api_key = INTERNAL_API_KEY (kunci arah AI -> backend).
    backend_base_url: str
    backend_api_key: str
    live_status_mode: str
    live_status_path: str
    live_status_timeout_seconds: float
    live_status_fixture: str
    intent_url: str
    intent_timeout_seconds: float
    intent_min_confidence: float

    # API: ai_api_key = AI_SERVICE_API_KEY (kunci yang dikirim backend saat memanggil layanan AI)
    ai_api_key: str

    # Asisten
    assistant_tool_mode: str
    retrieval_top_k: int
    retrieval_min_score: Optional[float]
    max_input_chars: int
    max_answer_words: int
    session_max_turns: int
    session_ttl_minutes: int
    restaurant_whatsapp: str
    restaurant_instagram: str

    # Survei
    survey_results_path: Path

    # Menu terkini dari backend (GET /public/menu + GET /public/info). "http" = baca backend dengan cache dan cadangan
    # menu.csv; "csv" = hanya menu.csv (tes, evaluasi, pengembangan offline). Bawaan mengikuti LIVE_STATUS_MODE.
    menu_source_mode: str = "csv"
    public_menu_path: str = "/api/v1/public/menu"
    public_info_path: str = "/api/v1/public/info"
    menu_cache_seconds: float = 30.0

    # ---- path turunan -------------------------------------------------
    @property
    def data_dir(self) -> Path:
        return self.home / "data"

    @property
    def storage_dir(self) -> Path:
        return self.home / "storage"

    @property
    def cache_dir(self) -> Path:
        return self.home / "cache"

    @property
    def reports_dir(self) -> Path:
        return self.home / "reports"

    @property
    def docs_dir(self) -> Path:
        return self.home / "docs"

    @property
    def menu_path(self) -> Path:
        return self.data_dir / "menu.csv"

    @property
    def menu_descriptions_path(self) -> Path:
        return self.data_dir / "menu_descriptions.csv"

    @property
    def restaurant_info_path(self) -> Path:
        return self.data_dir / "restaurant_info.md"

    @property
    def fixtures_dir(self) -> Path:
        return self.data_dir / "fixtures"

    @property
    def reviews_dir(self) -> Path:
        return self.data_dir / "reviews"

    @property
    def pricing_path(self) -> Path:
        return self.home / "config" / "pricing.yaml"

    @property
    def whatsapp_link(self) -> str:
        """Tautan wa.me outlet untuk `tindakan` asisten (081-38-935-935 -> https://wa.me/628138935935)."""
        digits = re.sub(r"\D", "", self.restaurant_whatsapp)
        if digits.startswith("0"):
            digits = "62" + digits[1:]
        return f"https://wa.me/{digits}"

    @property
    def effective_min_score(self) -> float:
        """Ambang skor retrieval. Skala skor berbeda per model embedding (lihat DECISIONS.md no. 13):
        0,30 untuk embedding mock, 0,66 dikalibrasi untuk gemini-embedding-2 (24 Nov 2026)."""
        if self.retrieval_min_score is not None:
            return self.retrieval_min_score
        return 0.30 if self.embed_provider == "mock" else 0.66

    def with_overrides(self, **changes) -> "Settings":
        return replace(self, **changes)


def load_settings(env: Optional[Mapping[str, str]] = None, *, load_dotenv_file: bool = True) -> Settings:
    """Bangun Settings dari mapping env (default: os.environ, setelah memuat .env)."""
    if env is None:
        if load_dotenv_file:
            try:
                from dotenv import load_dotenv

                home_hint = Path(os.environ.get("SUMPING_AI_HOME", DEFAULT_HOME))
                load_dotenv(home_hint / ".env", override=False)
            except ImportError:  # python-dotenv opsional
                pass
        env = os.environ

    get = lambda key, default="": (env.get(key) or default).strip()  # noqa: E731

    home = Path(get("SUMPING_AI_HOME", str(DEFAULT_HOME))).resolve()
    provider = get("LLM_PROVIDER", "mock").lower()
    fallback = get("LLM_FALLBACK_PROVIDER", "").lower()
    if provider not in VALID_PROVIDERS:
        raise ConfigError(f"LLM_PROVIDER harus salah satu dari {VALID_PROVIDERS}, bukan {provider!r}")
    if fallback and fallback not in VALID_PROVIDERS:
        raise ConfigError(f"LLM_FALLBACK_PROVIDER harus salah satu dari {VALID_PROVIDERS} atau kosong")

    gemini_key = get("GEMINI_API_KEY")
    embed_provider = get("EMBED_PROVIDER").lower()
    if not embed_provider:
        # Groq tidak punya embedding; embedding selalu Gemini kecuali mode mock/offline.
        embed_provider = "gemini" if (gemini_key and provider != "mock") else "mock"
    if embed_provider not in ("gemini", "mock"):
        raise ConfigError("EMBED_PROVIDER harus 'gemini' atau 'mock'")

    live_mode = get("LIVE_STATUS_MODE", "mock").lower()
    if live_mode not in ("http", "mock"):
        raise ConfigError("LIVE_STATUS_MODE harus 'http' atau 'mock'")

    menu_mode = get("MENU_SOURCE_MODE", "http" if live_mode == "http" else "csv").lower()
    if menu_mode not in ("http", "csv"):
        raise ConfigError("MENU_SOURCE_MODE harus 'http' atau 'csv'")

    tool_mode = get("ASSISTANT_TOOL_MODE", "planned").lower()
    if tool_mode not in ("planned", "llm"):
        raise ConfigError("ASSISTANT_TOOL_MODE harus 'planned' atau 'llm'")

    thinking = get("GEMINI_THINKING_BUDGET")
    min_score = get("RETRIEVAL_MIN_SCORE")
    survey_path = get("SURVEY_RESULTS_PATH")

    return Settings(
        app_name=get("APP_NAME", "Sumping.ai"),
        home=home,
        llm_provider=provider,
        llm_fallback_provider=fallback,
        gemini_api_key=gemini_key,
        gemini_model=get("GEMINI_MODEL"),
        gemini_embed_model=get("GEMINI_EMBED_MODEL"),
        gemini_thinking_budget=_num(thinking, None, int),
        groq_api_key=get("GROQ_API_KEY"),
        groq_model=get("GROQ_MODEL"),
        groq_json_mode=get("GROQ_JSON_MODE", "json_object").lower(),
        embed_provider=embed_provider,
        llm_timeout_seconds=_num(get("LLM_TIMEOUT_SECONDS"), 20.0),
        llm_max_retries=_num(get("LLM_MAX_RETRIES"), 3, int),
        llm_retry_after_max_seconds=_num(get("LLM_RETRY_AFTER_MAX_SECONDS"), 60.0),
        llm_rpm=_num(get("LLM_RPM"), 0, int),
        llm_cache_enabled=_bool(get("LLM_CACHE_ENABLED"), True),
        llm_temperature=_num(get("LLM_TEMPERATURE"), 0.2),
        backend_base_url=get("BACKEND_BASE_URL", "http://localhost:3000").rstrip("/"),
        # Nama env mengikuti api/.env.example; nama lama tetap diterima agar .env lama tidak rusak.
        backend_api_key=get("INTERNAL_API_KEY") or get("BACKEND_API_KEY"),
        live_status_mode=live_mode,
        live_status_path=get("LIVE_STATUS_PATH", "/api/v1/internal/live-status"),
        live_status_timeout_seconds=_num(get("LIVE_STATUS_TIMEOUT_SECONDS"), 3.0),
        live_status_fixture=get("LIVE_STATUS_FIXTURE", "live_status.json"),
        intent_url=get("INTENT_URL"),
        intent_timeout_seconds=_num(get("INTENT_TIMEOUT_SECONDS"), 2.0),
        intent_min_confidence=_num(get("INTENT_MIN_CONFIDENCE"), 0.6),
        ai_api_key=get("AI_SERVICE_API_KEY") or get("AI_API_KEY"),
        assistant_tool_mode=tool_mode,
        retrieval_top_k=_num(get("RETRIEVAL_TOP_K"), 5, int),
        retrieval_min_score=_num(min_score, None, float),
        max_input_chars=_num(get("MAX_INPUT_CHARS"), 500, int),
        max_answer_words=_num(get("MAX_ANSWER_WORDS"), 120, int),
        session_max_turns=_num(get("SESSION_MAX_TURNS"), 6, int),
        session_ttl_minutes=_num(get("SESSION_TTL_MINUTES"), 30, int),
        restaurant_whatsapp=get("RESTAURANT_WHATSAPP", "081-38-935-935"),
        restaurant_instagram=get("RESTAURANT_INSTAGRAM", "@warungpengkolanjati2"),
        survey_results_path=Path(survey_path) if survey_path else home / "data" / "survey" / "survey_classified.csv",
        menu_source_mode=menu_mode,
        public_menu_path=get("PUBLIC_MENU_PATH", "/api/v1/public/menu"),
        public_info_path=get("PUBLIC_INFO_PATH", "/api/v1/public/info"),
        menu_cache_seconds=_num(get("MENU_CACHE_SECONDS"), 30.0),
    )


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return load_settings()
