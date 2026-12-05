"""Pilih parameter bebas di data latih, lalu hitung holdout sekali.

Dipakai oleh Task 2 rencana: nilai `jeda_bersih_meja_menit` dan `ulangan` yang lama dipilih
dari data yang berbeda (kunjungan.csv), jadi harus dipilih ulang dari dataset repo.

Protokol:
  - 80% hari pertama = latih (96 hari), 20% terakhir = uji (24 hari).
  - Grid: jeda 0..8 menit, ulangan 1/3/5/7. Skor = rata-rata MAE hari biasa dan akhir pekan.
  - Holdout dihitung sekali, dengan parameter pemenang grid.

Keluaran: `docs/simulasi/hasil_akurasi.json` dan ringkasan ke layar.
"""
from __future__ import annotations

import json
import statistics
import sys
from pathlib import Path

import pandas as pd

AKAR = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(AKAR / "ml" / "scripts"))

from kalibrasi_simulasi import _meja_dari_usage, _tanggal_merah, bangun_kalibrasi  # noqa: E402

# `ml/service` bukan paket (tidak ada __init__.py), jadi modulnya dimuat dari path.
import importlib.util  # noqa: E402

_spec = importlib.util.spec_from_file_location(
    "simulasi_api", AKAR / "ml" / "service" / "app" / "simulasi" / "simulasi_api.py")
simulasi_api = importlib.util.module_from_spec(_spec)
sys.modules["simulasi_api"] = simulasi_api
_spec.loader.exec_module(simulasi_api)

VISITS = AKAR / "ml" / "data" / "sintetis" / "visits.csv"
KAL = AKAR / "ml" / "service" / "data" / "simulasi" / "kalibrasi_simulasi.json"
AKURASI = AKAR / "docs" / "simulasi" / "hasil_akurasi.json"
MEJA_JUMLAH, MEJA_KURSI = 27, 120


def siapkan(visits: pd.DataFrame) -> tuple[list[str], list[str], pd.DataFrame]:
    d = visits.loc[visits["attendance_status"] == "attended"].copy()
    d["visit_date"] = d["visit_date"].astype(str)
    d["jenis"] = d["day_type"].map({"weekday": "hari_biasa", "weekend": "akhir_pekan"})
    datang = pd.to_datetime(d["arrival_time"], format="mixed", utc=True)
    d["datang"] = datang.dt.tz_convert("Asia/Jakarta").dt.tz_localize(None)
    d["duduk"] = pd.to_datetime(d["seating_start_time"], format="mixed", utc=True) \
        .dt.tz_convert("Asia/Jakarta").dt.tz_localize(None)
    d["antre"] = (d["duduk"] - d["datang"]).dt.total_seconds() / 60
    # Hari libur diprediksi lewat profil akhir pekan, jadi tidak dipakai menilai model:
    # tidak ada hari libur di data yang benar-benar berperilaku seperti akhir pekan, sehingga
    # memasukkannya hanya menambah galat yang bukan salah model.
    merah = set(_tanggal_merah())
    hari = sorted(t for t in d["visit_date"].unique() if t not in merah)
    potong = int(round(len(hari) * 0.8))
    return hari[:potong], hari[potong:], d


def galat_per_jenis(kal: dict, d: pd.DataFrame, hari: list[str], meja: list[int],
                    lama: float, orang: float) -> dict[str, list[float]]:
    hasil: dict[str, list[float]] = {"hari_biasa": [], "akhir_pekan": []}
    for t in hari:
        r = d.loc[d["visit_date"] == t]
        if r.empty:
            continue
        sim = simulasi_api.jalankan_hari(kal, t, meja, lama, orang, 0.0)
        hasil[r["jenis"].iloc[0]].append(sim["rata"] - float(r["antre"].mean()))
    return hasil


def main() -> None:
    visits = pd.read_csv(VISITS)
    latih, uji, d = siapkan(visits)
    print(f"latih {len(latih)} hari (s.d. {latih[-1]}), uji {len(uji)} hari "
          f"({uji[0]} s.d. {uji[-1]})")

    # kondisi backend: rata-rata dari data latih saja
    dlatih = d.loc[d["visit_date"].isin(latih)]
    lama = round(float(dlatih["seating_duration_minutes"].mean()), 1)
    orang = round(float(dlatih["group_size"].mean()), 2)
    print(f"kondisi latih: lama {lama} menit, {orang} orang per grup")

    print("\ngrid (MAE hari biasa / akhir pekan)")
    print(" jeda" + "".join(f"{'R=' + str(r):>16s}" for r in (1, 3, 5, 7)))
    terbaik = None
    for jeda in range(9):
        sel = []
        for ulang in (1, 3, 5, 7):
            kal = bangun_kalibrasi(visits, latih, float(jeda), ulang, _tanggal_merah())
            meja = simulasi_api.susun_meja(MEJA_JUMLAH, MEJA_KURSI, kal)
            g = galat_per_jenis(kal, d, latih, meja, lama, orang)
            mae = {j: statistics.fmean(abs(x) for x in v) if v else float("nan")
                   for j, v in g.items()}
            skor = statistics.fmean(mae.values())
            sel.append(f"{mae['hari_biasa']:7.2f}/{mae['akhir_pekan']:7.2f}")
            if terbaik is None or skor < terbaik[0]:
                terbaik = (skor, jeda, ulang)
        print(f"{jeda:5d}" + "".join(f"{s:>16s}" for s in sel))

    _, jeda, ulang = terbaik
    print(f"\ndipakai: jeda {jeda} menit, {ulang} ulangan (dari data latih, bukan warisan)")

    # holdout sekali
    kal_uji = bangun_kalibrasi(visits, latih, float(jeda), ulang, _tanggal_merah())
    meja = simulasi_api.susun_meja(MEJA_JUMLAH, MEJA_KURSI, kal_uji)
    g = galat_per_jenis(kal_uji, d, uji, meja, lama, orang)

    print(f"\nholdout (sekali)")
    print(f"{'jenis':14s}{'hari':>5s}{'sim':>8s}{'nyata':>8s}{'galat':>8s}{'MAE':>8s}{'simpangan':>11s}")
    per_jenis = {}
    for jenis, v in g.items():
        nyata = [float(d.loc[d["visit_date"] == t, "antre"].mean())
                 for t in uji if not d.loc[d["visit_date"] == t].empty
                 and d.loc[d["visit_date"] == t, "jenis"].iloc[0] == jenis]
        if not nyata or not v:
            continue
        sim = statistics.fmean(nyata) + statistics.fmean(v)
        per_jenis[jenis] = {
            "hari_uji": len(v),
            "simulasi_semua_grup": round(sim, 2),
            "nyata_semua_grup": round(statistics.fmean(nyata), 2),
            "galat_menit": round(statistics.fmean(v), 2),
            "mae_menit": round(statistics.fmean(abs(x) for x in v), 2),
            "simpangan_harian_menit": round(statistics.pstdev(nyata), 2),
        }
        p = per_jenis[jenis]
        print(f"{jenis:14s}{p['hari_uji']:5d}{p['simulasi_semua_grup']:8.2f}"
              f"{p['nyata_semua_grup']:8.2f}{p['galat_menit']:+8.2f}"
              f"{p['mae_menit']:8.2f}{p['simpangan_harian_menit']:11.2f}")

    # kalibrasi final dari seluruh hari
    kal = bangun_kalibrasi(visits, sorted(d["visit_date"].unique()), float(jeda), ulang,
                           _tanggal_merah())
    # Komposisi meja HARUS dari table_usage.csv. Tanpa ini, `bangun_kalibrasi` memakai
    # cadangan yang diturunkan dari `assigned_table_id`, bukan dari kapasitas meja sebenarnya.
    meja_kal = _meja_dari_usage()
    if meja_kal:
        kal["meja"] = meja_kal
    KAL.parent.mkdir(parents=True, exist_ok=True)
    KAL.write_text(json.dumps(kal, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    hasil = {
        "protokol": ("kalibrasi 80% hari pertama; jeda bersih meja dan jumlah ulangan dipilih "
                     "dari data latih pada satu grid; diuji sekali pada 20% hari terakhir"),
        "sumber": "ml/data/sintetis/visits.csv, attendance_status=attended",
        "hari_latih": len(latih),
        "hari_uji": len(uji),
        "jeda_bersih_meja_menit": float(jeda),
        "ulangan": int(ulang),
        "kondisi": {"jumlah_meja": MEJA_JUMLAH, "kapasitas_total": MEJA_KURSI,
                    "rata_lama_duduk": lama, "rata_orang_per_grup": orang},
        "per_jenis_hari": per_jenis,
    }
    AKURASI.parent.mkdir(parents=True, exist_ok=True)
    AKURASI.write_text(json.dumps(hasil, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"\nkalibrasi final: {KAL.stat().st_size} byte, {kal['dibangkitkan_dari_hari']} hari")
    print(f"angka holdout  : {AKURASI}")


if __name__ == "__main__":
    main()
