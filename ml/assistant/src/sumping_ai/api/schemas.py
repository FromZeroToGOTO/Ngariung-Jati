"""Skema request/response API bagian Roy (Pydantic v2), lengkap dengan contoh untuk Swagger."""

from __future__ import annotations

from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

from ..assistant.service import AssistantResponse, SourceRef

__all__ = ["ChatRequest", "ChatResponse", "SurveySummaryResponse", "TopComplaint", "HealthResponse", "ErrorResponse",
           "SourceRef"]


class ChatRequest(BaseModel):
    model_config = ConfigDict(json_schema_extra={"examples": [
        {"message": "Apakah ada space kosong?", "session_id": "web-7f3a2c", "table_id": None},
        {"message": "Berapa harga Cobek Belut?", "session_id": "meja-12-ab91", "table_id": "12"},
    ]})

    message: str = Field(min_length=1, max_length=500, description="Pertanyaan pelanggan, maksimal 500 karakter.")
    session_id: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_.:-]+$",
                            description="ID sesi percakapan dari backend (tanpa data pribadi). Riwayat disimpan "
                                        "di memori: maksimal 6 giliran, kedaluwarsa 30 menit.")
    table_id: Optional[str] = Field(default=None, max_length=16, pattern=r"^[A-Za-z0-9_-]+$",
                                    description="Opsional. Nomor/ID meja bila asisten dibuka dari halaman QR meja.")

    @field_validator("message")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("message tidak boleh kosong")
        return value


class ChatResponse(AssistantResponse):
    model_config = ConfigDict(json_schema_extra={"examples": [{
        "answer": "Sampurasun! Wilujeng sumping di Warung Pengkolan Jati. Per pukul 12.30 WIB ada 3 meja kosong dari 27. "
                  "Saat ini 12 rombongan sedang menunggu, dengan estimasi tunggu sekitar 35 menit.",
        "language": "id", "intent": "status_antrean_meja", "sources": [], "tools_used": ["get_live_status"],
        "refused": False, "refusal_reason": None, "provider": "gemini", "latency_ms": 820,
    }, {
        "answer": "Sampurasun! Wilujeng sumping di Warung Pengkolan Jati. Cobek Belut harganya Rp25.000 per porsi.",
        "language": "id", "intent": "menu_harga", "sources": [{"source": "menu.csv", "id": "M11"}], "tools_used": [],
        "refused": False, "refusal_reason": None, "provider": "gemini", "latency_ms": 640,
    }]})


class TopComplaint(BaseModel):
    category: str = Field(examples=["waktu_tunggu"])
    count: int = Field(ge=0, examples=[14])
    quotes: list[str] = Field(default_factory=list, description="Maksimal 2 kutipan yang sudah dianonimkan.")


class SurveySummaryResponse(BaseModel):
    model_config = ConfigDict(json_schema_extra={"examples": [{
        "week_start": "2026-12-07", "week_end": "2026-12-13", "total": 86, "avg_rating": 4.12,
        "sentiment_share": {"positif": 0.698, "netral": 0.116, "negatif": 0.186},
        "top_complaints": [
            {"category": "waktu_tunggu", "count": 11, "quotes": ["Nunggu meja hampir dua jam.", "Pesanan baru datang setelah satu jam."]},
            {"category": "pelayanan", "count": 6, "quotes": ["Susah manggil waiters."]},
            {"category": "rasa", "count": 4, "quotes": ["Sambalnya hambar."]}],
        "summary_text": "Pada periode 2026-12-07 sampai 2026-12-13 terkumpul 86 respons survei dengan rata-rata rating 4,12 dari 5. ...",
        "actions": ["Pantau waktu tunggu meja dan pesanan pada jam sibuk.", "Lakukan pengarahan singkat tim pelayanan.",
                    "Tinjau konsistensi rasa bersama tim dapur."],
        "changes": {"prev_total": 74, "prev_avg_rating": 4.2, "total_delta": 12, "avg_rating_delta": -0.08,
                    "negative_share_delta_pp": 2.4},
        "generated_by": "gemini",
    }, {
        "week_start": "2026-11-02", "week_end": "2026-11-08", "total": 0, "avg_rating": None, "sentiment_share": {},
        "top_complaints": [], "summary_text": "Belum ada data survei untuk minggu ini", "actions": [], "changes": None,
        "generated_by": "none",
    }]})

    week_start: str
    week_end: str
    total: int = Field(ge=0)
    avg_rating: Optional[float] = None
    sentiment_share: dict[str, float] = Field(default_factory=dict, description="Proporsi 0-1 per sentimen.")
    top_complaints: list[TopComplaint] = Field(default_factory=list, description="Paling banyak tiga kategori.")
    summary_text: str
    actions: list[str] = Field(default_factory=list)
    changes: Optional[dict] = Field(default=None, description="Tambahan di luar kontrak inti: perubahan dari minggu "
                                                                "sebelumnya (null bila tidak ada data pembanding).")
    generated_by: str = Field(default="template", description="Tambahan: provider LLM penulis narasi, 'template', atau 'none'.")


class HealthResponse(BaseModel):
    model_config = ConfigDict(json_schema_extra={"examples": [{
        "status": "ok", "app_name": "Sumping.ai", "version": "0.1.0",
        "llm": {"provider": "gemini", "model": "gemini-3.6-flash", "fallback": "groq", "api_key_set": True},
        "kb": {"indexed": True, "chunks": 72, "embed_model": "gemini-embedding-2"},
        "live_status": {"mode": "http", "reachable": True},
        "intent": {"mode": "remote", "url_set": True},
        "survey": {"data_file_found": True},
    }]})

    status: str = Field(description="'ok' atau 'degraded' (ada komponen yang tidak siap; lihat rinciannya).")
    app_name: str
    version: str
    llm: dict
    kb: dict
    live_status: dict
    intent: dict
    survey: dict


class ErrorResponse(BaseModel):
    detail: str = Field(examples=["X-API-Key tidak valid"])
