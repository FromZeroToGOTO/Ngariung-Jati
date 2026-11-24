"""Endpoint model prediktif (Data Science): estimasi waktu tunggu, rekomendasi, prediksi kepadatan, simulasi.

SEMUA MASIH DUMMY: rumus sederhana dengan bentuk jawaban yang sudah sesuai kontrak.
Saat model Rayhan/Devario siap, cukup ganti isi fungsinya; bentuk request/response tetap.
"""

from collections import defaultdict

from fastapi import APIRouter

from ..schemas import (CrowdForecastRequest, CrowdForecastResponse, PrediksiJam, RecommendRequest,
                       RecommendResponse, Rekomendasi, SimulateRequest, SimulateResponse, HasilSimulasi,
                       WaitTimeRequest, WaitTimeResponse)

router = APIRouter()

JAM_DEFAULT = [f"{j:02d}:00" for j in range(10, 21)]  # dipakai bila riwayat kosong


@router.post("/wait-time", response_model=WaitTimeResponse, tags=["Model prediktif"],
             summary="Estimasi waktu tunggu antrean (dummy, pemilik model: Rayhan)")
def wait_time(body: WaitTimeRequest) -> WaitTimeResponse:
    # Ada meja kosong yang cukup -> hampir tidak perlu menunggu
    if body.meja.kosong > 0 and body.grup_di_depan == 0:
        return WaitTimeResponse(estimasi_menit=0, estimasi_min=0, estimasi_max=5, model_versi="dummy")
    # Rumus kasar: setiap meja kosong lagi kira-kira tiap (lama duduk / jumlah meja) menit
    per_grup = body.rata_rata_lama_duduk_menit / max(body.meja.total, 1)
    estimasi = round((body.grup_di_depan + 1) * per_grup * 1.5)
    estimasi = max(estimasi, 5)
    return WaitTimeResponse(estimasi_menit=estimasi, estimasi_min=round(estimasi * 0.8),
                            estimasi_max=round(estimasi * 1.4), model_versi="dummy")


@router.post("/recommend", response_model=RecommendResponse, tags=["Model prediktif"],
             summary="Rekomendasi menu (dummy, pemilik model: Devario)")
def recommend(body: RecommendRequest) -> RecommendResponse:
    di_keranjang = {item.menu_item_id for item in body.keranjang}
    hasil: list[Rekomendasi] = []
    for menu in body.menu_tersedia:
        if menu.menu_item_id in di_keranjang:
            continue
        varian = min(menu.varian, key=lambda v: v.harga)
        if body.budget_per_orang is not None and varian.harga > body.budget_per_orang * body.jumlah_orang:
            continue
        cocok = bool(set(body.preferensi) & set(menu.tag))
        hasil.append(Rekomendasi(
            menu_item_id=menu.menu_item_id, menu_variant_id=varian.id,
            alasan="Sesuai preferensi kamu" if cocok else "Menu yang sering dipesan",
            skor=0.9 if cocok else 0.6))
    hasil.sort(key=lambda r: r.skor, reverse=True)
    return RecommendResponse(rekomendasi=hasil[:5], model_versi="dummy")


@router.post("/crowd-forecast", response_model=CrowdForecastResponse, tags=["Model prediktif"],
             summary="Prediksi kepadatan per jam (dummy, pemilik model: Rayhan)")
def crowd_forecast(body: CrowdForecastRequest) -> CrowdForecastResponse:
    # Dummy: rata-rata grup per jam dari riwayat; tanpa riwayat pakai angka tetap
    per_jam: dict[str, list[int]] = defaultdict(list)
    orang_per_grup: list[float] = []
    for r in body.riwayat:
        per_jam[r.jam].append(r.grup_datang)
        if r.grup_datang:
            orang_per_grup.append(r.orang_datang / r.grup_datang)
    jam_list = sorted(per_jam) or JAM_DEFAULT
    rata_orang = sum(orang_per_grup) / len(orang_per_grup) if orang_per_grup else 4.0
    prediksi = []
    for jam in jam_list:
        nilai = per_jam.get(jam)
        grup = round(sum(nilai) / len(nilai)) if nilai else 8
        prediksi.append(PrediksiJam(jam=jam, prediksi_grup=grup, batas_bawah=max(round(grup * 0.75), 0),
                                    batas_atas=round(grup * 1.25)))
    total_orang = round(sum(p.prediksi_grup for p in prediksi) * rata_orang)
    return CrowdForecastResponse(tanggal=body.tanggal, per_jam=prediksi, total_prediksi_orang=total_orang,
                                 model_versi="dummy")


@router.post("/simulate", response_model=SimulateResponse, tags=["Model prediktif"],
             summary="Simulasi 'bagaimana jika' (dummy, pemilik model: Devario)")
def simulate(body: SimulateRequest) -> SimulateResponse:
    k, s = body.kondisi_sekarang, body.skenario
    tunggu_awal, antre_awal = 28, 14  # angka contoh kondisi sekarang
    rasio = (1 + s.kenaikan_pengunjung_persen / 100) * k.jumlah_meja / (k.jumlah_meja + s.tambah_meja)
    tunggu_baru = max(round(tunggu_awal * rasio), 0)
    antre_baru = max(round(antre_awal * rasio), 0)
    selisih = tunggu_awal - tunggu_baru
    arah = f"menurunkan rata-rata tunggu sekitar {selisih} menit" if selisih > 0 else \
        f"menaikkan rata-rata tunggu sekitar {-selisih} menit" if selisih < 0 else "tidak mengubah rata-rata tunggu"
    return SimulateResponse(
        sebelum=HasilSimulasi(rata_rata_tunggu_menit=tunggu_awal, antrean_terpanjang=antre_awal),
        sesudah=HasilSimulasi(rata_rata_tunggu_menit=tunggu_baru, antrean_terpanjang=antre_baru),
        kesimpulan=f"Skenario ini {arah} (hasil dummy).", model_versi="dummy")
