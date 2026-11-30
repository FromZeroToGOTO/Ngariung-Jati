"""Bentuk data request/response setiap endpoint, mengikuti docs/kontrak-api.md bagian "Kontrak layanan AI".

Pydantic memeriksa data yang masuk secara otomatis: tipe salah atau nilai di luar batas -> 422.
"""

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator

MODEL_VERSI = Field(description='Versi model yang menjawab; "dummy" selama model belum siap')


# ---------- 1. Estimasi waktu tunggu ----------
class InfoMeja(BaseModel):
    total: int = Field(ge=0, examples=[27])
    kosong: int = Field(ge=0, examples=[0])
    kosong_per_kapasitas: dict[str, int] = Field(default_factory=dict, examples=[{"4": 0, "6": 0}])


class WaitTimeRequest(BaseModel):
    waktu: datetime = Field(examples=["2026-11-22T05:10:00.000Z"])
    jumlah_orang: int = Field(ge=1, le=60, examples=[5])
    grup_di_depan: int = Field(ge=0, examples=[3])
    orang_di_depan: int = Field(ge=0, examples=[11])
    meja: InfoMeja
    rata_rata_lama_duduk_menit: float = Field(gt=0, le=300, examples=[62])


class WaitTimeResponse(BaseModel):
    estimasi_menit: int = Field(ge=0)
    estimasi_min: int = Field(ge=0)
    estimasi_max: int = Field(ge=0)
    model_versi: str = MODEL_VERSI


# ---------- 2. Rekomendasi menu ----------
class ItemKeranjang(BaseModel):
    menu_item_id: int = Field(ge=1)
    menu_variant_id: int | None = Field(default=None, ge=1)
    jumlah: int = Field(ge=1, le=100)


class VarianMenu(BaseModel):
    id: int = Field(ge=1)
    nama: str
    harga: int = Field(ge=0)


class MenuTersedia(BaseModel):
    menu_item_id: int = Field(ge=1)
    nama: str
    kategori: str
    tag: list[str] = Field(default_factory=list)
    varian: list[VarianMenu] = Field(min_length=1)


class RecommendRequest(BaseModel):
    jumlah_orang: int = Field(ge=1, le=60, examples=[4])
    keranjang: list[ItemKeranjang] = Field(default_factory=list)
    preferensi: list[str] = Field(default_factory=list, examples=[["pedas", "ikan"]])
    budget_per_orang: int | None = Field(default=None, ge=0, examples=[50000])
    waktu: datetime = Field(examples=["2026-11-22T05:40:00.000Z"])
    menu_tersedia: list[MenuTersedia] = Field(default_factory=list)


class Rekomendasi(BaseModel):
    menu_item_id: int
    menu_variant_id: int
    alasan: str
    skor: float = Field(ge=0, le=1)


class RecommendResponse(BaseModel):
    rekomendasi: list[Rekomendasi]
    model_versi: str = MODEL_VERSI


# ---------- 4. Analisis survei (rancangan: docs/rancangan_analisis_survei.md) ----------
# Sentimen dan kategori ditentukan dari TEKS komentar, bukan dari bintang.
Sentimen = Literal["positif", "negatif", "campuran"]
Kategori = Literal["rasa_makanan", "waktu_tunggu", "pelayanan", "harga", "suasana_tempat", "fasilitas_kebersihan",
                   "lokasi_akses", "lainnya"]


class SurveyAnalyzeRequest(BaseModel):
    survey_id: int = Field(ge=1, examples=[15])
    # Rating tetap dikirim backend untuk kelengkapan, tetapi TIDAK dipakai untuk menentukan sentimen/kategori
    rating: int = Field(ge=1, le=5, examples=[4])
    rating_rasa: int | None = Field(default=None, ge=1, le=5, examples=[5])
    rating_waktu_tunggu: int | None = Field(default=None, ge=1, le=5, examples=[2])
    rating_pelayanan: int | None = Field(default=None, ge=1, le=5, examples=[4])
    # Survei tanpa komentar tidak dikirim ke AI (lihat kontrak), jadi komentar wajib ada di sini
    komentar: str = Field(min_length=1, max_length=1000, examples=["Bakakaknya enak, tapi nunggunya lama"])


class SurveyAnalyzeResponse(BaseModel):
    sentimen: Sentimen
    kategori: list[Kategori] = Field(min_length=1, description="Topik yang dibahas komentar, minimal 1")
    skor_sentimen: float = Field(ge=0, le=1, description="Keyakinan model terhadap sentimen yang dipilih")
    model_versi: str = MODEL_VERSI


# ---------- 10. Sentimen ulasan menu (30 Nov 2026) ----------
# Sentimen dari TEKS ulasan saja, memakai aturan dan prompt yang sama dengan analisis survei (tanpa kategori).
class MenuReviewAnalyzeRequest(BaseModel):
    review_id: int = Field(ge=1, examples=[31])
    nama_menu: str = Field(min_length=1, max_length=100, examples=["Bakakak Ayam Kampung"])
    # Bintang dikirim sebagai konteks, TIDAK dipakai menentukan sentimen (sama dengan survei)
    rating: int = Field(ge=1, le=5, examples=[5])
    # Ulasan tanpa teks tidak dikirim ke AI, jadi teks wajib ada di sini
    ulasan: str = Field(min_length=1, max_length=500, examples=["Ayamnya empuk, bumbunya meresap"])


class MenuReviewAnalyzeResponse(BaseModel):
    sentimen: Sentimen
    skor_sentimen: float = Field(ge=0, le=1, description="Keyakinan model terhadap sentimen yang dipilih")
    model_versi: str = MODEL_VERSI


# ---------- 6. Prediksi kepadatan ----------
class RiwayatJam(BaseModel):
    tanggal: date
    jam: str = Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$", examples=["12:00"])
    grup_datang: int = Field(ge=0)
    orang_datang: int = Field(ge=0)


class CrowdForecastRequest(BaseModel):
    tanggal: date = Field(examples=["2026-11-24"])
    riwayat: list[RiwayatJam] = Field(default_factory=list)


class PrediksiJam(BaseModel):
    jam: str
    prediksi_grup: int = Field(ge=0)
    batas_bawah: int = Field(ge=0)
    batas_atas: int = Field(ge=0)


class CrowdForecastResponse(BaseModel):
    tanggal: date
    per_jam: list[PrediksiJam]
    total_prediksi_orang: int = Field(ge=0)
    model_versi: str = MODEL_VERSI


# ---------- 7. Simulasi "bagaimana jika" ----------
class Skenario(BaseModel):
    tambah_meja: int = Field(default=0, ge=-27, le=50, examples=[3])
    kenaikan_pengunjung_persen: float = Field(default=0, ge=-90, le=300, examples=[20])


class KondisiSekarang(BaseModel):
    jumlah_meja: int = Field(ge=1, examples=[27])
    kapasitas_total: int = Field(ge=1, examples=[120])
    rata_rata_lama_duduk_menit: float = Field(gt=0, le=300, examples=[62])
    rata_rata_orang_per_grup: float = Field(gt=0, le=60, examples=[3.7])


class SimulateRequest(BaseModel):
    tanggal: date = Field(examples=["2026-11-24"])
    skenario: Skenario
    kondisi_sekarang: KondisiSekarang

    @model_validator(mode="after")
    def meja_tidak_habis(self):
        if self.kondisi_sekarang.jumlah_meja + self.skenario.tambah_meja < 1:
            raise ValueError("jumlah meja setelah skenario minimal 1")
        return self


class HasilSimulasi(BaseModel):
    rata_rata_tunggu_menit: int = Field(ge=0)
    antrean_terpanjang: int = Field(ge=0)


class SimulateResponse(BaseModel):
    sebelum: HasilSimulasi
    sesudah: HasilSimulasi
    kesimpulan: str
    model_versi: str = MODEL_VERSI


# ---------- Intent (dipakai asisten; rancangan di docs/rancangan_intent.md) ----------
Intent = Literal["menu_harga", "ketersediaan_menu", "status_antrean_meja", "status_pesanan", "info_outlet",
                 "booking", "cara_pesan_bayar", "keluhan", "sapaan", "di_luar_topik"]


class IntentRequest(BaseModel):
    text: str = Field(min_length=1, max_length=500, examples=["Bisa booking Sabtu? Terus bakakak berapa?"])


class IntentItem(BaseModel):
    intent: Intent
    confidence: float = Field(ge=0, le=1)


class IntentResponse(BaseModel):
    intents: list[IntentItem] = Field(min_length=1, max_length=2,
                                      description="1-2 intent, urut dari keyakinan tertinggi")
    ambigu: bool = Field(description="true = maksud tidak jelas; asisten balik bertanya")
    model_versi: str = MODEL_VERSI
