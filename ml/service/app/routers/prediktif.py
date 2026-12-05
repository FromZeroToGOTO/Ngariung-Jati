"""Endpoint model prediktif: waktu tunggu/kepadatan dan endpoint prediktif lainnya."""

from collections import defaultdict
import logging
from pathlib import Path
from zoneinfo import ZoneInfo

import joblib
import pandas as pd
from fastapi import APIRouter

from ..schemas import (CrowdForecastRequest, CrowdForecastResponse, PrediksiJam, RecommendRequest,
                       RecommendResponse, Rekomendasi, SimulateRequest, SimulateResponse, HasilSimulasi,
                       WaitTimeRequest, WaitTimeResponse)

router = APIRouter()
logger = logging.getLogger(__name__)

JAM_DEFAULT = [f"{j:02d}:00" for j in range(9, 18)]
MODEL_DIR = Path(__file__).resolve().parents[3] / "models"


def _muat_wait_model():
    path = MODEL_DIR / "wait_time.joblib"
    if not path.exists():
        return None
    try:
        return joblib.load(path)
    except Exception:
        logger.exception("Gagal memuat model waktu tunggu dari %s; memakai fallback", path)
        return None


def _muat_crowd_model():
    path = MODEL_DIR / "crowd_forecast.joblib"
    if not path.exists():
        return None
    try:
        return joblib.load(path)
    except Exception:
        logger.exception("Gagal memuat model kepadatan dari %s; memakai fallback", path)
        return None


WAIT_BUNDLE = _muat_wait_model()
CROWD_BUNDLE = _muat_crowd_model()


@router.post("/wait-time", response_model=WaitTimeResponse, tags=["Model prediktif"],
             summary="Estimasi waktu tunggu antrean")
def wait_time(body: WaitTimeRequest) -> WaitTimeResponse:
    if WAIT_BUNDLE is not None:
        waktu_wib = (body.waktu.replace(tzinfo=ZoneInfo("Asia/Jakarta")) if body.waktu.tzinfo is None
                     else body.waktu.astimezone(ZoneInfo("Asia/Jakarta")))
        hour = waktu_wib.hour
        weekend = 1 if waktu_wib.weekday() >= 5 else 0
        columns = WAIT_BUNDLE["feature_columns"]
        frame = pd.DataFrame([{
            "group_size": body.jumlah_orang,
            "hour": hour,
            "groups_ahead_at_entry": body.grup_di_depan,
            "people_ahead_at_entry": body.orang_di_depan,
            "tables_empty_at_entry": body.meja.kosong,
            "occupied_tables_at_entry": max(body.meja.total - body.meja.kosong, 0),
            "day_weekend": weekend,
        }])[columns]
        estimasi = max(round(float(WAIT_BUNDLE["model"].predict(frame)[0])), 0)
        estimasi_min = max(round(estimasi * 0.75), 0)
        estimasi_max = round(estimasi * 1.25)
        return WaitTimeResponse(estimasi_menit=estimasi, estimasi_min=estimasi_min,
                                estimasi_max=max(estimasi_max, estimasi),
                                model_versi="rayhan-wait-v1")

    if body.meja.kosong > 0 and body.grup_di_depan == 0:
        estimasi = 0
    else:
        per_grup = body.rata_rata_lama_duduk_menit / max(body.meja.total, 1)
        estimasi = max(round((body.grup_di_depan + 1) * per_grup * 1.5), 5)
    return WaitTimeResponse(estimasi_menit=estimasi, estimasi_min=round(estimasi * 0.8),
                            estimasi_max=round(estimasi * 1.4),
                            model_versi="cadangan-rumus")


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
             summary="Prediksi kepadatan per jam")
def crowd_forecast(body: CrowdForecastRequest) -> CrowdForecastResponse:
    per_jam: dict[str, list[int]] = defaultdict(list)
    orang_per_grup: list[float] = []
    for r in body.riwayat:
        per_jam[r.jam].append(r.grup_datang)
        if r.grup_datang:
            orang_per_grup.append(r.orang_datang / r.grup_datang)
    jam_list = sorted(per_jam) or JAM_DEFAULT
    rata_orang = sum(orang_per_grup) / len(orang_per_grup) if orang_per_grup else 4.0
    weekday = body.tanggal.weekday()
    prediksi = []
    for jam in jam_list:
        riwayat = per_jam.get(jam)
        if riwayat:
            nilai_riwayat = round(sum(riwayat) / len(riwayat))
        else:
            nilai_riwayat = 8

        if CROWD_BUNDLE is not None:
            hour = int(jam.split(":", 1)[0])
            frame = pd.DataFrame([{"hour": hour, "weekday": weekday,
                                   "weekend": int(weekday >= 5)}])[CROWD_BUNDLE["feature_columns"]]
            nilai_model = round(float(CROWD_BUNDLE["model"].predict(frame)[0]))
            grup = round((nilai_model + nilai_riwayat) / 2) if riwayat else nilai_model
            versi = "rayhan-crowd-v1"
        else:
            grup = nilai_riwayat
            versi = "cadangan-riwayat"
        grup = max(grup, 0)
        prediksi.append(PrediksiJam(jam=jam, prediksi_grup=grup,
                                    batas_bawah=max(round(grup * 0.75), 0),
                                    batas_atas=round(grup * 1.25)))
    total_orang = round(sum(p.prediksi_grup for p in prediksi) * rata_orang)
    return CrowdForecastResponse(tanggal=body.tanggal, per_jam=prediksi,
                                 total_prediksi_orang=total_orang, model_versi=versi)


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
