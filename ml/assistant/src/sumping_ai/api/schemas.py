"""Skema request/response API asisten dan ringkasan survei (Pydantic v2), lengkap dengan contoh untuk Swagger.

Mengikuti docs/kontrak-api.md bagian "Kontrak layanan AI": nama field bahasa Indonesia, JSON polos tanpa
amplop `status/data`, `model_versi` di setiap jawaban, dan error bawaan FastAPI `{"detail": "..."}`.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

__all__ = ["ChatRequest", "ChatResponse", "Tindakan", "RiwayatPesan", "KonteksPelanggan", "SurveiItem",
           "SurveySummaryRequest", "SurveySummaryResponse", "HealthResponse", "ServiceHealthResponse",
           "ErrorResponse"]

Sentimen = Literal["positif", "campuran", "negatif"]
Kategori = Literal["rasa_makanan", "waktu_tunggu", "pelayanan", "harga", "suasana_tempat", "fasilitas_kebersihan",
                   "lokasi_akses", "lainnya"]


# --------------------------------------------------------------------------- asisten
class RiwayatPesan(BaseModel):
    peran: Literal["pengguna", "asisten"]
    isi: str = Field(min_length=1, max_length=2000)


class KonteksAntrean(BaseModel):
    nomor: Optional[str] = Field(default=None, max_length=16, examples=["A037"])
    status: Optional[str] = Field(default=None, max_length=30, examples=["menunggu"])
    posisi: Optional[int] = Field(default=None, ge=0, examples=[3])
    estimasi_min: Optional[int] = Field(default=None, ge=0, examples=[20])
    estimasi_max: Optional[int] = Field(default=None, ge=0, examples=[35])


class PesananKunjungan(BaseModel):
    status: Optional[str] = Field(default=None, max_length=30, examples=["dimasak"])
    menu: list[str] = Field(default_factory=list, max_length=50)


class KonteksKunjungan(BaseModel):
    meja: list[str] = Field(default_factory=list, max_length=10, examples=[["M05"]])
    pesanan: list[PesananKunjungan] = Field(default_factory=list, max_length=30)


class KonteksPelanggan(BaseModel):
    """Data milik penanya yang ditambahkan backend dari `queue_token`/`session_token` (tanpa nama dan nomor HP)."""
    antrean: Optional[KonteksAntrean] = None
    kunjungan: Optional[KonteksKunjungan] = None


class ChatRequest(BaseModel):
    model_config = ConfigDict(json_schema_extra={"examples": [
        {"pesan": "Masih ada meja kosong nggak? Kami ber-6", "riwayat": [], "waktu": "2026-11-22T05:30:00.000Z"},
        {"pesan": "Masih lama nggak antreannya?",
         "riwayat": [{"peran": "pengguna", "isi": "Halo"}, {"peran": "asisten", "isi": "Halo! Ada yang bisa dibantu?"}],
         "konteks": {"antrean": {"nomor": "A037", "status": "menunggu", "posisi": 3, "estimasi_min": 20,
                                 "estimasi_max": 35}},
         "waktu": "2026-11-22T05:30:00.000Z"},
    ]})

    pesan: str = Field(min_length=1, max_length=500, description="Pertanyaan pelanggan, 1-500 karakter.")
    riwayat: list[RiwayatPesan] = Field(default_factory=list, max_length=10,
                                        description="Maksimal 10 pesan terakhir, terlama di depan. Obrolan tidak "
                                                    "disimpan oleh layanan AI.")
    konteks: Optional[KonteksPelanggan] = Field(default=None, description="Opsional: `antrean` atau `kunjungan` "
                                                                          "milik penanya.")
    waktu: Optional[datetime] = Field(default=None, description="Waktu permintaan (ISO 8601 UTC), untuk konteks hari.")

    @field_validator("pesan")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("pesan tidak boleh kosong")
        return value


class Tindakan(BaseModel):
    label: str = Field(examples=["Lihat menu"])
    link: str = Field(examples=["/menu"], description="Hanya /menu, /antrean/daftar, /booking, atau link WA outlet.")


class ChatResponse(BaseModel):
    model_config = ConfigDict(json_schema_extra={"examples": [{
        "jawaban": "Sampurasun! Wilujeng sumping di Warung Pengkolan Jati. Per pukul 12.45 WIB semua 27 meja sedang "
                   "terisi dan 41 rombongan menunggu, estimasi sekitar 90–120 menit untuk rombongan baru.",
        "tindakan": [{"label": "Daftar antrean", "link": "/antrean/daftar"}],
        "model_versi": "gemini:gemini-3.6-flash",
    }, {
        "jawaban": "Bakakak Ayam Kampung: Sedang Rp120.000 / Besar Rp125.000 per ekor.",
        "tindakan": [{"label": "Lihat menu", "link": "/menu"}],
        "model_versi": "templat",
    }]})

    jawaban: str
    tindakan: list[Tindakan] = Field(default_factory=list, description="Tombol saran, maksimal 2.")
    model_versi: str = Field(description="`<provider>:<model>` bila dijawab LLM, `templat` bila dijawab aturan/templat.")


# --------------------------------------------------------------------------- ringkasan survei
class SurveiItem(BaseModel):
    rating: int = Field(ge=1, le=5)
    rating_rasa: Optional[int] = Field(default=None, ge=1, le=5)
    rating_waktu_tunggu: Optional[int] = Field(default=None, ge=1, le=5)
    rating_pelayanan: Optional[int] = Field(default=None, ge=1, le=5)
    komentar: Optional[str] = Field(default=None, max_length=1000)
    sentimen: Optional[Sentimen] = Field(default=None, description="null = belum dianalisis")
    kategori: Optional[list[Kategori]] = None
    waktu: datetime = Field(description="Waktu survei dikirim (ISO 8601 UTC); dikelompokkan per tanggal WIB.")


class SurveySummaryRequest(BaseModel):
    model_config = ConfigDict(json_schema_extra={"examples": [{
        "dari": "2026-11-16", "sampai": "2026-11-22",
        "survei": [{"rating": 4, "rating_rasa": 5, "rating_waktu_tunggu": 2, "rating_pelayanan": 4,
                    "komentar": "Bakakaknya enak banget, tapi nunggu makanannya agak lama", "sentimen": "campuran",
                    "kategori": ["rasa_makanan", "waktu_tunggu"], "waktu": "2026-11-22T06:45:00.000Z"}],
    }]})

    dari: date
    sampai: date
    survei: list[SurveiItem] = Field(default_factory=list, max_length=500, description="Maksimal 500 survei terbaru.")

    @model_validator(mode="after")
    def _valid_range(self) -> "SurveySummaryRequest":
        if self.sampai < self.dari:
            raise ValueError("sampai tidak boleh sebelum dari")
        return self


class SurveySummaryResponse(BaseModel):
    model_config = ConfigDict(json_schema_extra={"examples": [{
        "ringkasan": "Pada periode 2026-11-16 sampai 2026-11-22 terkumpul 38 respons survei dengan rata-rata rating "
                     "4,3 dari 5. ...",
        "poin_positif": ["Rasa paling sering dipuji: 21 dari 27 respons positif menyinggung hal ini.",
                         "Rata-rata nilai aspek rasa 4,6 dari 5."],
        "poin_perbaikan": ["Waktu tunggu (3 dari 3 respons negatif): Pantau waktu tunggu meja dan pesanan pada jam "
                           "sibuk, lalu sesuaikan jumlah petugas atau alur dapur. Contoh komentar: \"Nunggu makanannya "
                           "hampir satu jam.\""],
        "model_versi": "templat",
    }, {
        "ringkasan": "Belum ada data survei untuk minggu ini", "poin_positif": [], "poin_perbaikan": [],
        "model_versi": "templat",
    }]})

    ringkasan: str
    poin_positif: list[str] = Field(default_factory=list)
    poin_perbaikan: list[str] = Field(default_factory=list, description="Paling banyak tiga keluhan teratas.")
    model_versi: str


# --------------------------------------------------------------------------- kesehatan & error
class HealthResponse(BaseModel):
    model_config = ConfigDict(json_schema_extra={"examples": [{
        "status": "ok", "app_name": "Sumping.ai", "version": "0.2.0",
        "llm": {"provider": "gemini", "model": "gemini-3.6-flash", "fallback": "groq", "api_key_set": True},
        "kb": {"indexed": True, "chunks": 72, "embed_model": "gemini-embedding-2"},
        "live_status": {"mode": "http", "reachable": True},
        "intent": {"mode": "remote", "url_set": True},
        "menu": {"mode": "http", "sumber": "backend", "jumlah_menu": 53, "pajak_persen": 10},
    }]})

    status: str = Field(description="'ok' atau 'degraded' (ada komponen yang tidak siap; lihat rinciannya).")
    app_name: str
    version: str
    llm: dict
    kb: dict
    live_status: dict
    intent: dict
    menu: Optional[dict] = Field(default=None, description=(
        "Sumber menu yang sedang dipakai asisten: 'backend' (database, GET /public/menu), 'salinan_terakhir' "
        "(backend gagal, memakai menu terakhir yang berhasil dibaca), atau 'menu_csv' (mode csv / backend belum "
        "pernah terbaca)."))


class ServiceHealthResponse(BaseModel):
    """Bentuk `GET /health` di kontrak; aplikasi mandiri hanya melaporkan model miliknya."""
    status: str = Field(examples=["ok"])
    model: dict[str, str] = Field(examples=[{"assistant": "siap", "survey_summary": "siap"}])


class ErrorResponse(BaseModel):
    detail: str = Field(examples=["API key tidak valid"])
