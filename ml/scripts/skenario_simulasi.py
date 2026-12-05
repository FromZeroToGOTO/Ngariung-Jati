"""Bangkitkan docs/simulasi/hasil_skenario.json dari kalibrasi yang sekarang dipakai.

Berkas ini sudah ada di repo (commit 7c26e4d) dengan angka dari kalibrasi lama, jadi harus
disinkronkan setiap kali kalibrasi berubah. Isinya dipakai untuk menjawab pertanyaan
"berapa tunggu kalau tambah 3 meja" tanpa menjalankan layanan.
"""
import importlib.util
import json
import sys
from pathlib import Path

AKAR = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location(
    "simulasi_api", AKAR / "ml/service/app/simulasi/simulasi_api.py")
mod = importlib.util.module_from_spec(spec)
sys.modules["simulasi_api"] = mod
spec.loader.exec_module(mod)

KAL = AKAR / "ml/service/data/simulasi/kalibrasi_simulasi.json"
KELUARAN = AKAR / "docs/simulasi/hasil_skenario.json"

kal = mod.muat_kalibrasi(KAL)
MEJA, KURSI = 27, 120

HARI = (
    ("Selasa 24 November 2026 (hari biasa)", "2026-11-24",
     kal["jenis_hari"]["hari_biasa"]["rata_lama"],
     kal["jenis_hari"]["hari_biasa"]["rata_orang"]),
    ("Sabtu 28 November 2026 (akhir pekan)", "2026-11-28",
     kal["jenis_hari"]["akhir_pekan"]["rata_lama"],
     kal["jenis_hari"]["akhir_pekan"]["rata_orang"]),
)

SKENARIO = (
    ("sekarang", 0, 0.0),
    ("+3 meja kapasitas 4", 3, 0.0),
    ("pengunjung +20%", 0, 20.0),
    ("+3 meja kap 4, pengunjung +20%", 3, 20.0),
)


def kalimat(awal: int, baru: int, antre_awal: int, antre_baru: int) -> str:
    if baru == awal:
        arah = f"tidak mengubah rata-rata tunggu, dari {awal} menjadi {baru} menit"
    elif baru < awal:
        arah = f"menurunkan rata-rata tunggu {awal - baru} menit, dari {awal} menjadi {baru} menit"
    else:
        arah = f"menaikkan rata-rata tunggu {baru - awal} menit, dari {awal} menjadi {baru} menit"
    return (f"Skenario ini {arah}, dengan antrean terpanjang {antre_awal} menjadi "
            f"{antre_baru} grup.")


keluaran = {}
for label, tanggal, lama, orang in HARI:
    dasar = mod.jalankan_hari(kal, tanggal, mod.susun_meja(MEJA, KURSI, kal), lama, orang, 0.0)
    baris = []
    for nama, tambah, naik in SKENARIO:
        meja = mod.susun_meja(MEJA + tambah, KURSI + tambah * 4, kal)
        r = mod.jalankan_hari(kal, tanggal, meja, lama, orang, naik)
        if nama == "sekarang":
            teks = f"Kondisi sekarang: rata-rata tunggu {r['rata']:.0f} menit."
        else:
            teks = kalimat(int(round(dasar["rata"])), int(round(r["rata"])),
                           dasar["antre_terpanjang"], r["antre_terpanjang"])
        baris.append({"skenario": nama, "menit": int(round(r["rata"])),
                      "antrean_grup": r["antre_terpanjang"], "kesimpulan": teks})
    # kapasitas 6 hanya bisa dihitung langsung, tidak lewat kontrak
    r6 = mod.jalankan_hari(kal, tanggal, [6] * (MEJA + 3), lama, orang, 0.0)
    baris.append({"skenario": "+3 meja kapasitas 6 (di luar kontrak)",
                  "menit": int(round(r6["rata"])), "antrean_grup": r6["antre_terpanjang"],
                  "kesimpulan": "dihitung langsung, bukan lewat kontrak"})
    keluaran[label] = {"tanggal": tanggal, "skenario": baris}

KELUARAN.write_text(json.dumps(keluaran, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
print(f"{KELUARAN}  {KELUARAN.stat().st_size} byte")
for label, isi in keluaran.items():
    print(f"\n{label}")
    for b in isi["skenario"]:
        print(f"  {b['skenario']:34s} {b['menit']:3d} menit  {b['antrean_grup']:3d} grup")
