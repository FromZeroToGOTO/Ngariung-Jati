"""
uji_metrik_contoh.py: memverifikasi angka metrik yang bersumber dari BERKAS CONTOH.

Hanya memakai berkas yang ada DI DALAM repo:
  docs/contoh/analitik_contoh.csv
  docs/contoh/analitik_agustus_libur.csv
  ml/assistant/data/menu.csv

Jalankan dari akar repo:
    python ml/analitik/uji_metrik_contoh.py


Angka yang diuji adalah yang tertulis di docs/metrik-analitik.md bagian 4.5 dan 4.7.
Metrik yang butuh tabel operasional (antrean, waktu tunggu, dapur, survei) TIDAK diuji
di sini, karena datanya tidak ada di repo. Itu diuji terpisah oleh pemiliknya masing-masing.

Bila ada angka yang berbeda, DOKUMEN yang salah, bukan skrip ini.
"""

import csv
import datetime
import pathlib
import statistics
import sys
from collections import Counter, defaultdict

AKAR = pathlib.Path(__file__).resolve().parents[2]
CSV_NOV = AKAR / "docs" / "contoh" / "analitik_contoh.csv"
CSV_AGU = AKAR / "docs" / "contoh" / "analitik_agustus_libur.csv"
KATALOG = AKAR / "ml" / "assistant" / "data" / "menu.csv"

lulus = 0
gagal = 0


def cek(nama, dapat, harap, toleransi=0):
    global lulus, gagal
    if isinstance(harap, float) or isinstance(dapat, float):
        benar = abs(float(dapat) - float(harap)) <= toleransi
    else:
        benar = dapat == harap
    if benar:
        lulus += 1
        print(f"  OK    {nama:46s} {dapat}")
    else:
        gagal += 1
        print(f"  BEDA  {nama:46s} dapat={dapat!r} dokumen={harap!r}")


def baca(path):
    with path.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def persen(bagian, total):
    return None if not total else round(100.0 * bagian / total, 1)


# Hari libur, disalin dari api/src/config/libur-nasional.js.
# Wajib: tanggal merah tidak bisa dikenali dari tanggal saja.
LIBUR = {"2026-08-17", "2026-08-25"}


def golongkan(tanggal):
    if tanggal in LIBUR:
        return "tanggal_merah"
    return "akhir_pekan" if datetime.date.fromisoformat(tanggal).weekday() >= 5 else "hari_biasa"


for wajib in (CSV_NOV, CSV_AGU, KATALOG):
    if not wajib.exists():
        print(f"Berkas tidak ada: {wajib}")
        sys.exit(1)

csv_nov = baca(CSV_NOV)
csv_agu = baca(CSV_AGU)
kategori = {r["nama"]: r["kategori"] for r in baca(KATALOG)}

print(f"CSV November : {len(csv_nov):,} baris")
print(f"CSV Agustus  : {len(csv_agu):,} baris")
print(f"Katalog menu : {len(kategori)} menu")

# ------------------------------------------------------- semesta B: November
print("\n=== METRIK DARI CSV NOVEMBER ===")
porsi = Counter()
rupiah = Counter()
per_kat = defaultdict(lambda: [0, 0])
per_tgl = Counter()
for r in csv_nov:
    j = int(r["jumlah"])
    h = int(r["harga_satuan"])
    porsi[r["nama_menu"]] += j
    rupiah[r["nama_menu"]] += j * h
    per_tgl[r["tanggal"]] += j
    k = kategori.get(r["nama_menu"], "tidak_dikenal")
    per_kat[k][0] += j
    per_kat[k][1] += j * h

total_porsi = sum(porsi.values())
total_rupiah = sum(rupiah.values())

cek("impor.total_porsi", total_porsi, 37439)
cek("impor.total_pendapatan", total_rupiah, 660667500)
cek("impor.jumlah_tanggal", len(per_tgl), 27)
cek("impor.jumlah_menu", len(porsi), 53)
cek("impor.jumlah_varian", len({(r["nama_menu"], r["nama_varian"]) for r in csv_nov}), 58)

puncak = max(per_tgl.values())
seri = sorted(t for t, v in per_tgl.items() if v == puncak)
cek("impor.tren.puncak_porsi", puncak, 2394)
cek("impor.tren.puncak_seri_pada", seri, ["2026-11-01", "2026-11-08"])
cek("impor.tren.tersepi", min(per_tgl.items(), key=lambda kv: kv[1]), ("2026-11-26", 960))
cek("impor.variasi_harian_persen",
    round(100.0 * statistics.stdev(list(per_tgl.values())) / statistics.mean(list(per_tgl.values())), 1),
    39.1, toleransi=0.2)

cek("menu.porsi_terjual (B)", total_porsi, 37439)
cek("menu.teratas_porsi[0].nama", porsi.most_common(1)[0][0], "Nasi")
cek("menu.teratas_porsi[0].porsi", porsi.most_common(1)[0][1], 9736)
cek("menu.teratas_pendapatan[0].nama", rupiah.most_common(1)[0][0], "Bakakak Ayam Kampung")
cek("menu.teratas_pendapatan[0].rupiah", rupiah.most_common(1)[0][1], 143975000)
cek("menu.konsentrasi_persen",
    persen(sum(v for _, v in rupiah.most_common(5)), total_rupiah), 50.1, toleransi=0.1)
cek("menu.nilai_per_porsi (B)", round(total_rupiah / total_porsi), 17647, toleransi=1)
cek("menu.tidak_terjual", 53 - len(porsi), 0)

cek("menu.sebaran_kategori[makanan].porsi", per_kat["makanan"][0], 22228)
cek("menu.sebaran_kategori[makanan].persen", persen(per_kat["makanan"][0], total_porsi), 59.4, toleransi=0.1)
cek("menu.sebaran_kategori[minuman].porsi", per_kat["minuman"][0], 12152)
cek("menu.sebaran_kategori[minuman].persen", persen(per_kat["minuman"][0], total_porsi), 32.5, toleransi=0.1)
cek("menu.sebaran_kategori[tidak_dikenal]", per_kat["tidak_dikenal"][0], 0)

kantong = defaultdict(list)
for t, v in per_tgl.items():
    kantong[golongkan(t)].append(v)
cek("menu.porsi_per_jenis_hari[B].hari_biasa.hari", len(kantong["hari_biasa"]), 20)
cek("menu.porsi_per_jenis_hari[B].hari_biasa.rata",
    round(statistics.mean(kantong["hari_biasa"])), 1076, toleransi=1)
cek("menu.porsi_per_jenis_hari[B].akhir_pekan.hari", len(kantong["akhir_pekan"]), 7)
cek("menu.porsi_per_jenis_hari[B].akhir_pekan.rata",
    round(statistics.mean(kantong["akhir_pekan"])), 2276, toleransi=1)
cek("menu.porsi_per_jenis_hari[B].tanggal_merah.hari", len(kantong["tanggal_merah"]), 0)

# -------------------------------------------------------- semesta B: Agustus
print("\n=== METRIK DARI CSV AGUSTUS (menguji cabang tanggal merah) ===")
agu_tgl = Counter()
for r in csv_agu:
    agu_tgl[r["tanggal"]] += int(r["jumlah"])
kantong_agu = defaultdict(list)
for t, v in agu_tgl.items():
    kantong_agu[golongkan(t)].append(v)
cek("agustus.hari_biasa.hari", len(kantong_agu["hari_biasa"]), 4)
cek("agustus.hari_biasa.rata", round(statistics.mean(kantong_agu["hari_biasa"])), 1019, toleransi=1)
cek("agustus.akhir_pekan.hari", len(kantong_agu["akhir_pekan"]), 2)
cek("agustus.tanggal_merah.hari", len(kantong_agu["tanggal_merah"]), 1)
cek("agustus.tanggal_merah.porsi_17agu", agu_tgl["2026-08-17"], 2466)

# Bila libur diabaikan, hari biasa salah
tanpa_libur = [v for t, v in agu_tgl.items() if datetime.date.fromisoformat(t).weekday() < 5]
cek("agustus.tanpa_libur.hari", len(tanpa_libur), 5)
cek("agustus.tanpa_libur.rata", round(statistics.mean(tanpa_libur)), 1309, toleransi=1)

print("\n" + "=" * 72)
print(f"HASIL: {lulus} cocok, {gagal} beda")
print("=" * 72)
if gagal:
    print("\nAngka yang BEDA berarti dokumen atau skrip harus diperbaiki.")
    sys.exit(1)
print("\nSemua angka jalur CSV di docs/metrik-analitik.md terverifikasi.")
