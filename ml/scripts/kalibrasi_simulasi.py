"""Pembangkit kalibrasi untuk mesin simulasi antrean.

Membaca dataset sintetis repo (`ml/data/sintetis/visits.csv`) dan menulis satu berkas JSON
kecil yang dibaca `ml/service/app/simulasi/simulasi_api.py` saat melayani. Layanan tidak
membaca CSV dan tidak butuh pandas; semua perhitungan berat berhenti di sini.

Jalankan:
    python ml/scripts/kalibrasi_simulasi.py
    python ml/scripts/kalibrasi_simulasi.py --keluaran <path> --latih 96

Kenapa tanggal merah diperlakukan sebagai akhir pekan: fitur "bagaimana jika" dipakai untuk
mengira-ngira hari libur juga, dan pola kunjungan rumah makan pada hari libur nasional lebih
dekat ke akhir pekan (keluarga datang berombongan) daripada ke hari kerja.

Dua hari libur di dataset (2026-08-17, 2026-08-25) berisi 70 dan 75 grup, jadi tidak
menunjukkan pola akhir pekan. Itu bukan bantahan: generator sintetis menulis
`holiday_uplift: {"status": "unknown", "used_in_simulation": false}`, artinya keramaian libur
tidak pernah dimodelkan. Hari libur karenanya dikeluarkan dari kalibrasi, bukan dipakai
sebagai bukti hari kerja maupun akhir pekan. Keputusan ini asumsi operasional, bukan temuan
data, dan ditulis begitu di `docs/simulasi/model-simulasi.md`.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import pandas as pd

AKAR = Path(__file__).resolve().parents[2]
VISITS = AKAR / "ml" / "data" / "sintetis" / "visits.csv"
KELUARAN = AKAR / "ml" / "service" / "data" / "simulasi" / "kalibrasi_simulasi.json"
LIBUR = AKAR / "shared" / "data" / "libur-nasional.json"

PROFIL_JAM = range(9, 18)  # jam buka 09.00-18.00, kedatangan hanya di dalamnya
KUANTIL = range(5, 100, 5)
JENIS = ("hari_biasa", "akhir_pekan")
PETA_JENIS = {"weekday": "hari_biasa", "weekend": "akhir_pekan"}


def _bagian(seri: pd.Series) -> dict[str, float]:
    """Porsi tiap nilai, diurutkan menurut nilainya, berjumlah 1."""
    total = float(seri.sum())
    return {str(k): round(float(v) / total, 6) for k, v in sorted(seri.items())}


def _profil_jam(visits: pd.DataFrame) -> dict[str, float]:
    jam = visits["jam"].value_counts().reindex(PROFIL_JAM, fill_value=0)
    porsi = _bagian(jam)
    # buang jam tanpa kedatangan supaya berkas tetap kecil; bobot nol tidak menambah apa pun
    return {h: p for h, p in porsi.items() if p > 0}


def _baca(visits: pd.DataFrame) -> pd.DataFrame:
    """Saring ke kunjungan yang benar-benar duduk, lalu turunkan kolom turunan."""
    d = visits.loc[visits["attendance_status"] == "attended"].copy()
    if d.empty:
        raise ValueError("tidak ada kunjungan attended di sumber; kalibrasi tidak bisa dibangun")

    d["visit_date"] = d["visit_date"].astype(str)
    d["jenis"] = d["day_type"].map(PETA_JENIS)
    tidak_dikenal = d.loc[d["jenis"].isna(), "day_type"].unique().tolist()
    if tidak_dikenal:
        raise ValueError(f"day_type tidak dikenal: {tidak_dikenal}")

    datang = pd.to_datetime(d["arrival_time"], format="mixed", utc=True)
    # WIB = UTC+7. Jam dipakai untuk profil kedatangan, jadi harus waktu lokal.
    d["jam"] = (datang.dt.tz_convert("Asia/Jakarta")).dt.hour
    d = d.loc[d["jam"].isin(PROFIL_JAM)]
    if d.empty:
        raise ValueError("tidak ada kedatangan di dalam jam buka 09.00-18.00")
    return d


def _tanggal_merah(akar: Path = AKAR) -> list[str]:
    """Tanggal libur nasional dari kalender bersama, urut menaik.

    Kalender yang sama dipakai backend JS dan generator pesanan, jadi tidak ada daftar
    kedua yang bisa menyimpang. Kalau berkasnya tidak ada, kembalikan daftar kosong:
    kalibrasi tetap bisa dibangun, hanya tanpa penanganan khusus hari libur.
    """
    berkas = akar / "shared" / "data" / "libur-nasional.json"
    if not berkas.is_file():
        return []
    isi = json.loads(berkas.read_text(encoding="utf-8"))
    return sorted(x["date"] for x in isi.get("dates", []))


def bangun_kalibrasi(visits: pd.DataFrame, hari: list[str], jeda: float,
                     ulangan: int, tanggal_merah: list[str] | None = None) -> dict:
    """Bangun dict kalibrasi dari kunjungan pada `hari` saja.

    `hari` menentukan hari mana yang dipakai menghitung profil. Untuk kalibrasi final,
    isi dengan seluruh hari; untuk memilih parameter, isi dengan hari latih saja.
    """
    d = _baca(visits)
    merah = set(tanggal_merah or [])
    if merah:
        # Hari libur diprediksi sebagai akhir pekan (lihat docstring modul), jadi tidak boleh
        # ikut membentuk profil hari kerja. Kalau tetap ikut, mesin memakai keranjang yang
        # tidak pernah ia akui sebagai milik hari itu.
        d = d.loc[~d["visit_date"].isin(merah)]
    d = d.loc[d["visit_date"].isin(set(hari))]
    if d.empty:
        raise ValueError("tidak ada kunjungan pada hari yang diminta")

    jenis_hari = {}
    for jenis in JENIS:
        j = d.loc[d["jenis"] == jenis]
        if j.empty:
            raise ValueError(f"tidak ada kunjungan {jenis} pada hari yang diminta")
        ukuran = j.loc[j["group_size"] > 0, "group_size"].value_counts().sort_index()
        lama = j["seating_duration_minutes"].astype(float)
        jenis_hari[jenis] = {
            "grup_per_hari": round(float(j.groupby("visit_date").size().mean()), 2),
            "hari_teramati": int(j["visit_date"].nunique()),
            "rata_lama": round(float(lama.mean()), 2),
            "rata_orang": round(float(j["group_size"].mean()), 2),
            "profil_jam": _profil_jam(j),
            "ukuran_grup": _bagian(ukuran),
            "lama_duduk_kuantil": [round(float(lama.quantile(q / 100)), 1) for q in KUANTIL],
        }

    meja = d.dropna(subset=["assigned_table_id"]) if "assigned_table_id" in d else d.iloc[0:0]
    # Komposisi meja yang benar datang dari table_usage.csv lewat _meja_dari_usage(); di sini
    # hanya dihitung dari jumlah meja yang benar-benar terpakai, sebagai cadangan.
    per_meja = (meja.groupby("assigned_table_id")["group_size"].max().sort_values()
                if not meja.empty else pd.Series(dtype="int64"))

    return {
        "versi": "antrean-kejadian-v1",
        "sumber": "ml/data/sintetis/visits.csv, attendance_status=attended",
        "dibangkitkan_dari_hari": int(d["visit_date"].nunique()),
        "jeda_bersih_meja_menit": float(jeda),
        "ulangan": int(ulangan),
        "tanggal_merah": list(tanggal_merah or []),
        "meja": {
            "jumlah": int(per_meja.size) or 27,
            "kapasitas_total": int(per_meja.sum()) or 120,
            "kapasitas_kecil": 4,
            "kapasitas_besar": 6,
            "porsi_besar": 0.2222,
        },
        "jenis_hari": jenis_hari,
    }


def _meja_dari_usage(akar: Path = AKAR) -> dict:
    """Komposisi meja dari table_usage.csv, sumber yang benar untuk kapasitas per meja."""
    berkas = akar / "ml" / "data" / "sintetis" / "table_usage.csv"
    if not berkas.is_file():
        return {}
    t = pd.read_csv(berkas)
    per_meja = t.groupby("table_id")["table_capacity"].first()
    if per_meja.empty:
        return {}
    besar = int((per_meja >= 6).sum())
    return {
        "jumlah": int(per_meja.size),
        "kapasitas_total": int(per_meja.sum()),
        "kapasitas_kecil": int(per_meja.min()),
        "kapasitas_besar": int(per_meja.max()),
        "porsi_besar": round(besar / per_meja.size, 4),
    }


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--visits", type=Path, default=VISITS)
    p.add_argument("--keluaran", type=Path, default=KELUARAN)
    p.add_argument("--latih", type=int, default=0,
                   help="pakai N hari pertama saja (0 = seluruh hari)")
    p.add_argument("--jeda", type=float, default=3.0)
    p.add_argument("--ulangan", type=int, default=7)
    a = p.parse_args()

    visits = pd.read_csv(a.visits)
    hari = sorted(visits.loc[visits["attendance_status"] == "attended", "visit_date"].unique())
    if a.latih:
        hari = hari[:a.latih]

    kal = bangun_kalibrasi(visits, hari, a.jeda, a.ulangan, _tanggal_merah())
    meja = _meja_dari_usage()
    if meja:
        kal["meja"] = meja

    a.keluaran.parent.mkdir(parents=True, exist_ok=True)
    a.keluaran.write_text(json.dumps(kal, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{a.keluaran}  {a.keluaran.stat().st_size} byte  "
          f"{kal['dibangkitkan_dari_hari']} hari  jeda {kal['jeda_bersih_meja_menit']}  "
          f"ulangan {kal['ulangan']}")


if __name__ == "__main__":
    main()
