"""Membangun data pesanan sintetis dari data kunjungan sintetis.

Masukan (dibaca saja, tidak pernah diubah):

* ``ml/data/sintetis/visits.csv``, ``queue.csv``, ``table_usage.csv``,
  ``hourly_summary.csv``.
* ``ml/assistant/data/menu.csv`` sebagai satu-satunya sumber menu.
* ``api/src/config/libur-nasional.js`` dibaca lewat Node saat dijalankan,
  jadi daftar tanggal merah tidak pernah disalin ke dalam berkas ini.

Keluaran (di ``ml/data/sintetis/pesanan/``): ``orders.csv``,
``order_items.csv``, ``bills.csv``, ``payments.csv``, dan
``ringkasan_pesanan.json``. Pustaka bawaan Python saja.

Jalankan::

    python ml/scripts/generate_pesanan.py --seed 2026
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import random
import statistics
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

# ---------------------------------------------------------------------------
# PAPAN SETELAN
# Semua angka perilaku ada di sini, tidak di dalam fungsi. Tanda asal:
# [PIC] nomor pertanyaan PIC, [REPO] skema/berkas repo, [MENU] menu.csv,
# [KUNJUNGAN] data kunjungan, [DEV] turunan aturan, [ASUMSI] tebakan.
# ---------------------------------------------------------------------------

AKAR_REPO = Path(__file__).resolve().parents[2]
FOLDER_DATA = AKAR_REPO / "ml" / "data" / "sintetis"
FOLDER_KELUARAN = FOLDER_DATA / "pesanan"
PATH_MENU = AKAR_REPO / "ml" / "assistant" / "data" / "menu.csv"
PATH_LIBUR = AKAR_REPO / "api" / "src" / "config" / "libur-nasional.js"

ZONA_WAKTU = timezone(timedelta(hours=7))  # [REPO] semua TIMESTAMPTZ +07:00
FORMAT_WAKTU = "%Y-%m-%dT%H:%M:%S%z"

# --- Tugas 1: pembacaan data ------------------------------------------------

STATUS_HADIR = "attended"  # [RAIHAN] hanya kunjungan yang benar-benar duduk
JAM_SIBUK_ATAS_MEDIAN = True  # [DEV] keputusan 4: jam sibuk = di atas median hari itu

# --- Tugas 1b: tanggal merah -----------------------------------------------

CADANGAN_GIT_LIBUR = ("main", "origin/main")  # [DEV] berkas belum ada di branch ini
SKRIP_NODE_LIBUR = """
const fs = require('node:fs');
const sumber = fs.readFileSync(0, 'utf8');
const tanpa_export = sumber.replace(/^export\\s+/gm, '');
const jalankan = new Function(tanpa_export + '\\n;return LIBUR_NASIONAL;');
process.stdout.write(JSON.stringify(jalankan()));
"""

# --- Tugas 2: waktu saji dari komponen PIC ---------------------------------

JEDA_PESAN_MENIT = (3, 10)  # [DEV] jeda duduk ke pesan pertama
MASAK_SEPI_MENIT = 10  # [PIC] Q33 saat tidak sibuk
MASAK_SIBUK_MENIT = (10, 20)  # [PIC] Q33 saat sibuk
ANTRE_DAPUR_MENIT = (3, 5)  # [DEV] antre dapur sebelum masuk masak
ANTAR_MENIT = (3, 5)  # [DEV] antar dari dapur ke meja
ANTRE_DAPUR_MINIMUM = 3  # [DEV] lantai penyusutan
ANTAR_MINIMUM = 3  # [DEV] lantai penyusutan
MASAK_MINIMUM = 10  # [PIC] Q33 masak tercepat 10 menit
JEDA_PESAN_MINIMUM = 3  # [DEV] lantai penyusutan
SAJI_MINIMUM_MENIT = 16  # [DEV] batas bawah waktu saji, PIC 18
SAJI_MAKSIMUM_MENIT = 35  # [DEV] batas atas waktu saji, PIC 18
MIN_MAKAN_MENIT = 10  # [PIC] Q40 tamu butuh minimal 10 menit untuk makan

# --- Tugas 3: kelas menu menurut sisa waktu --------------------------------

MASAK_KELAS = {"cepat": 10, "normal": 15, "lama": 20}  # [PIC] Q33 masak 10-20 menit
# Kelas cepat tidak boleh di bawah MASAK_MINIMUM (10 menit, PIC Q33), kalau tidak
# pesanan yang disusutkan jatuh ke 5 menit dan melanggar aturan 8 milik kamus ini.
# Karena tiga kelas hanya punya rentang 10-20 menit, jarak antar kelas 5 menit:
# cepat 10, normal 15, lama 20.
KELAS_CADANGAN = "cepat"  # [DEV] selalu ada satu kelas yang muat

# --- Tugas 4: komposisi pesanan dan porsi ----------------------------------

PORSI_ORANG_PER_EKOR_BAKAKAK = 3.5  # [PIC] Q32 satu ekor untuk 3-4 orang
PORSI_ORANG_PER_EKOR_NILA = 2.5  # [PIC] Q32 satu ekor untuk 2-3 orang
PORSI_LAUK_LAIN_PER_ORANG = 0.45  # [PIC] Q32 lauk lain 0.45 porsi per orang

PELUANG_MENU_PIC = {  # [DEV] dasar [PIC] 19
    "Bakakak Ayam Kampung": 0.761,
    "Nila Bakar": 0.601,
    "Cobek Belut": 0.340,
    "Karedok": 0.02,
    "Nila Cobek": 0.374,
}
PELUANG_BAKAKAK_PER_PESANAN = 0.94  # [DEV]
PORSI_SAYUR = 0.15  # [ASUMSI]
PORSI_LAUK_PELENGKAP = 0.25  # [ASUMSI]
PELUANG_NASI = 0.90  # [ASUMSI]
PELUANG_SAMBEL = 0.50  # [ASUMSI]
PELUANG_SAMBEL_BERSAMA_BAKAKAK = 0.85  # [PIC] 20
PELUANG_KAREDOK_BERSAMA_BAKAKAK = 0.55  # [PIC] 20
PELUANG_GORENGAN = 0.45  # [ASUMSI]
PORSI_MINUMAN = {0: 10, 1: 65, 2: 25}  # [ASUMSI] persen gelas per orang
BOBOT_MINUMAN = {  # [ASUMSI]
    "Es Teh Manis": 6,
    "Es Teh Tawar": 4,
    "Air Mineral": 3,
    "Teh Manis Panas": 2,
    "Es Jeruk": 2,
}
PELUANG_MINUMAN_LAIN = 0.10  # [ASUMSI] minuman di luar lima teratas
PELUANG_NILA_GORENG = 0.18  # [ASUMSI] tidak ada di daftar PIC 19
PELUANG_LAUK_LAIN = {  # [ASUMSI] lauk utama di luar daftar PIC 19, bobot satu pilihan
    "Ayam Goreng Bawang": 10,
    "Goreng Belut": 8,
    "Sate Sapi": 6,
    "Garang Asem": 5,
    "Oseng Ati Ampela": 5,
}
PELUANG_LAUK_TAMBAHAN = 0.35  # [ASUMSI] peluang ada satu lauk tambahan
PELUANG_SAYUR = 0.45  # [ASUMSI] peluang ada satu sayur
PELUANG_LAUK_PELENGKAP = 0.35  # [ASUMSI] peluang ada satu lauk pelengkap
PELUANG_CEMILAN = 0.10  # [ASUMSI]
PORSI_GORENGAN = 0.50  # [ASUMSI] bungkus per orang
PORSI_SAYUR_LAUK = 0.40  # [ASUMSI] porsi karedok per orang

DAFTAR_SAYUR = (
    "Tumis Kangkung",
    "Tumis Genjer",
    "Tumis Peda",
    "Tumis Jengkol",
    "Goreng Asin Peda",
    "Goreng Jengkol",
    "Pencok Kacang",
    "Pencok Leunca",
)  # [MENU] Goreng Asin Peda dan Goreng Jengkol ditambahkan supaya 53 menu terpakai semua.
# Sebelumnya keduanya tidak ada di kolam mana pun, sehingga nol kali dipesan dan model
# yang dilatih dari data ini tidak akan pernah merekomendasikan keduanya.
DAFTAR_PELENGKAP = ("Mendoan", "Tempe Goreng", "Tahu Goreng", "Cimplung")  # [MENU]
DAFTAR_NASI = ("Nasi", "Nasi Tutug Oncom")  # [MENU]
DAFTAR_SAMBEL = ("Sambel Terasi", "Sambel Tomat", "Sambel Surawung")  # [MENU]
DAFTAR_GORENGAN = ("Bala-bala", "Cireng", "Gehu", "Pisang Goreng")  # [MENU]
DAFTAR_CEMILAN = ("Bubur Candil Campur", "Tahu Gejrot")  # [MENU]
DAFTAR_NILA = ("Nila Bakar", "Nila Cobek", "Nila Goreng")  # [MENU]
BAKAKAK = "Bakakak Ayam Kampung"  # [MENU]
VARIAN_UTAMA = "Reguler"  # [MENU] varian bawaan 48 menu

# --- Tugas 5: tagihan, pembayaran, pembatalan ------------------------------

PELUANG_PESAN_LAGI = 0.30  # [ASUMSI]
JEDA_PESAN_LAGI_MENIT = (20, 40)  # [ASUMSI]
SUMBER = {"qr_meja": 60, "waiters": 40}  # [ASUMSI]
PELUANG_ITEM_BATAL = 0.02  # [ASUMSI]
PELUANG_ITEM_BATAL_SERING_HABIS = 0.15  # [PIC] Q2
METODE = {"qris_simulasi": 55, "tunai_kasir": 45}  # [ASUMSI]
LOKASI_QRIS = {"meja": 60, "kasir": 40}  # [ASUMSI]
SPLIT = {"tidak_dibagi": 70, "bagi_rata": 20, "per_item": 10}  # [ASUMSI]
PELUANG_QRIS_GAGAL_DULU = 0.03  # [ASUMSI]
JEDA_TAGIHAN_MENIT = (3, 8)  # [ASUMSI]
JEDA_BAYAR_MENIT = (1, 3)  # [ASUMSI]
MIN_RANTAI_MENIT = (
    JEDA_PESAN_MINIMUM + ANTRE_DAPUR_MINIMUM + MASAK_MINIMUM + ANTAR_MINIMUM
)  # [DEV] rangkaian terpendek pesan sampai saji pada jam sibuk
MIN_RANTAI_SUSULAN_MENIT = (
    ANTRE_DAPUR_MINIMUM + MASAK_KELAS["cepat"] + ANTAR_MINIMUM
)  # [DEV] susulan berisi menu kelas cepat, tanpa jeda pesan awal
JEDA_MASUK_DAPUR_MENIT = (0, 2)  # [DEV] dapur menerima tiket hampir seketika
PELUANG_SUSULAN_GORENGAN = 0.30  # [ASUMSI]
PELUANG_SUSULAN_CEMILAN = 0.20  # [ASUMSI]
PELUANG_SUSULAN_NASI = 0.20  # [ASUMSI]
PORSI_SUSULAN_NASI = 0.30  # [ASUMSI] nasi tambahan hanya untuk sebagian orang
PORSI_SUSULAN_MINUMAN = 0.50  # [ASUMSI] gelas tambahan hanya untuk sebagian orang
PELUANG_BAKAKAK_UKURAN_BESAR = 0.45  # [ASUMSI] grup 4 orang ke atas
PELUANG_LEMON_TEA_ES = 0.70  # [ASUMSI]
ALASAN_BATAL_HABIS = "Bahan habis"  # [PIC] Q2
ALASAN_BATAL_UBAH = "Diganti pelanggan"  # [REPO] contoh skema
MIN_MAKAN_USIA_SIMPAN = 0  # [DEV] penjaga: sisa makan tidak pernah negatif

RATA_LAMA_DUDUK_LAMA = 59.95  # [LAMA] kalibrasi simulasi 124 hari yang sudah ada

KOLOM_ORDERS = (
    "order_id",
    "visit_id",
    "sumber",
    "status",
    "catatan",
    "waktu_pesan",
    "waktu_masuk_dapur",
    "waktu_dimasak",
    "waktu_siap",
    "waktu_disajikan",
    "waktu_batal",
    "alasan_batal",
)  # [REPO] orders
KOLOM_ORDER_ITEMS = (
    "order_id",
    "kode_menu",
    "nama_menu",
    "nama_varian",
    "harga_satuan",
    "jumlah",
    "dibatalkan",
    "alasan_batal",
    "waktu_batal",
    "waktu_disampaikan",
)  # [REPO] order_items
KOLOM_BILLS = (
    "bill_id",
    "visit_id",
    "nomor",
    "total",
    "metode_split",
    "jumlah_bagian",
    "status",
    "waktu_dibuat",
    "waktu_lunas",
)  # [REPO] bills
KOLOM_PAYMENTS = (
    "payment_id",
    "bill_id",
    "bagian_ke",
    "jumlah",
    "metode",
    "lokasi",
    "simulasi",
    "status",
    "waktu_bayar",
)  # [REPO] payments


# ---------------------------------------------------------------------------
# Tugas 1: pembacaan data
# ---------------------------------------------------------------------------


def _baca_csv(path: Path) -> list[dict]:
    with Path(path).open(newline="", encoding="utf-8") as berkas:
        return list(csv.DictReader(berkas))


def baca_jam_sibuk(path: Path) -> dict[str, set[int]]:
    """Tanggal -> himpunan jam sibuk (``arriving_groups`` di atas median hari itu)."""
    per_hari: dict[str, dict[int, int]] = {}
    for baris in _baca_csv(path):
        tanggal = baris["date"]
        per_hari.setdefault(tanggal, {})[int(baris["hour"])] = int(baris["arriving_groups"])

    hasil: dict[str, set[int]] = {}
    for tanggal, per_jam in per_hari.items():
        median = statistics.median(per_jam.values())
        if JAM_SIBUK_ATAS_MEDIAN:
            hasil[tanggal] = {jam for jam, nilai in per_jam.items() if nilai > median}
        else:  # pragma: no cover - cabang alternatif, tidak dipakai
            hasil[tanggal] = {jam for jam, nilai in per_jam.items() if nilai >= median}
    return hasil


def _jalankan_node_libur(sumber_js: str) -> dict[str, str]:
    try:
        proses = subprocess.run(
            ["node", "-e", SKRIP_NODE_LIBUR],
            input=sumber_js,
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
    except FileNotFoundError as galat:  # pragma: no cover - node terpasang di mesin ini
        raise RuntimeError(f"Node tidak ditemukan di PATH: {galat}") from galat
    if proses.returncode != 0:
        raise RuntimeError(f"Node gagal membaca daftar libur nasional: {proses.stderr.strip()}")
    return json.loads(proses.stdout)


def _sumber_libur_dari_git(path_js: Path) -> str | None:
    path_js = Path(path_js)
    try:
        relatif = path_js.resolve().relative_to(AKAR_REPO).as_posix()
    except ValueError:
        relatif = path_js.as_posix()
    for ref in CADANGAN_GIT_LIBUR:
        proses = subprocess.run(
            ["git", "show", f"{ref}:{relatif}"],
            cwd=str(AKAR_REPO),
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
        if proses.returncode == 0 and proses.stdout.strip():
            return proses.stdout
    return None


_CACHE_LIBUR: dict[str, str] | None = None


def baca_libur_nasional(path_js: Path = PATH_LIBUR) -> dict[str, str]:
    """Tanggal merah dari ``api/src/config/libur-nasional.js``, dibaca lewat Node."""
    global _CACHE_LIBUR
    path_js = Path(path_js)
    if _CACHE_LIBUR is not None and path_js == PATH_LIBUR:
        return dict(_CACHE_LIBUR)

    sumber = path_js.read_text(encoding="utf-8") if path_js.exists() else None
    if sumber is None:
        sumber = _sumber_libur_dari_git(path_js)
    if sumber is None:
        raise RuntimeError(
            f"Node tidak bisa membaca daftar libur nasional dari {path_js}: "
            "berkas tidak ditemukan, baik di disk maupun di git."
        )

    libur = _jalankan_node_libur(sumber)
    if path_js == PATH_LIBUR:
        _CACHE_LIBUR = dict(libur)
    return libur


def baca_kunjungan(folder: Path) -> list[dict]:
    """Kunjungan duduk, digabung dari empat CSV kunjungan."""
    folder = Path(folder)
    libur = baca_libur_nasional(PATH_LIBUR)
    jam_sibuk = baca_jam_sibuk(folder / "hourly_summary.csv")
    antre = {b["visit_id"]: float(b["waiting_time_minutes"]) for b in _baca_csv(folder / "queue.csv")}
    meja = {b["visit_id"]: b["table_id"] for b in _baca_csv(folder / "table_usage.csv")}

    kunjungan: list[dict] = []
    for baris in _baca_csv(folder / "visits.csv"):
        if baris["attendance_status"] != STATUS_HADIR:
            continue
        if not baris["seating_start_time"] or not baris["departure_time"]:
            continue  # pragma: no cover - baris attended selalu punya kedua waktu
        duduk = datetime.fromisoformat(baris["seating_start_time"])
        pulang = datetime.fromisoformat(baris["departure_time"])
        tanggal = baris["visit_date"]
        kunjungan.append(
            {
                "visit_id": baris["visit_id"],
                "tanggal": tanggal,
                "jam_duduk": duduk,
                "jam_pulang": pulang,
                "jumlah_orang": int(baris["group_size"]),
                "meja": meja.get(baris["visit_id"], ""),
                "antre_menit": antre.get(baris["visit_id"], 0.0),
                "jam_sibuk": duduk.hour in jam_sibuk.get(tanggal, set()),
                "tanggal_merah": tanggal in libur,
                "nama_libur": libur.get(tanggal, ""),
            }
        )
    kunjungan.sort(key=lambda k: (k["jam_duduk"], k["visit_id"]))
    return kunjungan


def _urai_varian(baris: dict) -> list[tuple[str, int]]:
    mentah = (baris.get("varian") or "").strip()
    if not mentah:
        return [(VARIAN_UTAMA, int(baris["harga"]))]
    harga = {}
    for potong in (baris.get("varian_harga") or "").split(";"):
        if "=" in potong:
            nama, nilai = potong.split("=", 1)
            harga[nama.strip()] = int(nilai)
    return [(nama.strip(), harga[nama.strip()]) for nama in mentah.split("|")]


def baca_menu(path: Path) -> list[dict]:
    """53 menu dari ``menu.csv`` assistant, lengkap dengan varian dan harganya."""
    menu: list[dict] = []
    for baris in _baca_csv(path):
        menu.append(
            {
                "kode": baris["id"],
                "nama": baris["nama"],
                "kategori": baris["kategori"],
                "tag": [t.strip() for t in (baris.get("tag") or "").split(";") if t.strip()],
                "kelas": baris["kelas_masak"],
                "varian": _urai_varian(baris),
                "sering_habis": (baris.get("sering_habis") or "").strip().lower() == "true",
                "terlaris": (baris.get("terlaris") or "").strip().lower() == "true",
                "satuan": baris["satuan"],
            }
        )
    return menu


def _muat_kategori() -> dict[str, str]:
    if not PATH_MENU.exists():  # pragma: no cover - menu selalu ada di repo
        return {}
    return {m["nama"]: m["kategori"] for m in baca_menu(PATH_MENU)}


KATEGORI: dict[str, str] = _muat_kategori()  # nama menu -> kategori, untuk tes


# ---------------------------------------------------------------------------
# Tugas 2 dan 3: waktu saji dan kelas menu
# ---------------------------------------------------------------------------


def kelas_yang_muat(sisa_masak_menit: float) -> set[str]:
    """Kelas menu yang masih sempat dimasak. Selalu ada minimal satu kelas."""
    muat = {kelas for kelas, menit in MASAK_KELAS.items() if menit <= sisa_masak_menit}
    return muat or {KELAS_CADANGAN}


def _susutkan(nilai: int, lantai: int, kelebihan: list[int]) -> int:
    """Kurangi ``nilai`` sampai ``lantai`` selama masih ada kelebihan yang harus dibuang."""
    if kelebihan[0] <= 0:
        return nilai
    ambil = min(kelebihan[0], nilai - lantai)
    if ambil <= 0:
        return nilai
    kelebihan[0] -= ambil
    return nilai - ambil


def rencana_waktu(
    jam_duduk: datetime,
    jam_pulang: datetime,
    jam_sibuk: bool,
    rnd: random.Random,
    masak_wajib: int | None = None,
    jeda_pesan_wajib: int | None = None,
) -> dict:
    """Waktu pesan dan waktu saji dari komponen PIC Q33, dijepit agar tidak melewati pulang.

    Anggaran total (jeda pesan + antre + masak + antar) tidak boleh melebihi
    ``lama duduk - MIN_MAKAN_MENIT``, supaya tamu selalu punya waktu makan minimal
    10 menit sebelum pulang (PIC Q40).

    ``masak_wajib`` dan ``jeda_pesan_wajib`` dipakai pesanan susulan: isinya minuman
    dan camilan kelas cepat, dan ``jam_duduk`` yang diberikan sudah merupakan waktu
    pesan susulan itu sendiri, jadi jeda pesannya nol.
    """
    durasi = int((jam_pulang - jam_duduk).total_seconds() // 60)
    anggaran = max(0, durasi - MIN_MAKAN_MENIT)

    jeda_pesan = jeda_pesan_wajib if jeda_pesan_wajib is not None else rnd.randint(*JEDA_PESAN_MENIT)
    antre = rnd.randint(*ANTRE_DAPUR_MENIT)
    antar = rnd.randint(*ANTAR_MENIT)
    if masak_wajib is not None:
        masak = masak_wajib
    else:
        masak = rnd.randint(*MASAK_SIBUK_MENIT) if jam_sibuk else MASAK_SEPI_MENIT

    kelebihan = [(jeda_pesan + antre + masak + antar) - anggaran]
    if kelebihan[0] > 0:
        # Urutan penyusutan: jeda pesan dulu, lalu antre dan antar, masak paling akhir
        # supaya waktu masak tetap dalam rentang PIC Q33 selama masih mungkin.
        jeda_pesan = _susutkan(jeda_pesan, JEDA_PESAN_MINIMUM, kelebihan)
        antre = _susutkan(antre, ANTRE_DAPUR_MINIMUM, kelebihan)
        antar = _susutkan(antar, ANTAR_MINIMUM, kelebihan)
        masak = _susutkan(masak, MASAK_MINIMUM, kelebihan)

    jam_pesan = jam_duduk + timedelta(minutes=jeda_pesan)
    total_saji = antre + masak + antar

    # Aturan 7 kamus (PIC Q40) mewajibkan saji 15-60 menit. Bila anggaran waktu
    # sempit sehingga total_saji jatuh di bawah 15 menit, antre dapur dan antar
    # dinaikkan lagi sampai batas bawah terpenuhi. Sisa makan boleh berkurang,
    # tetapi tidak pernah di bawah nol, karena tamu tetap harus dilayani.
    if total_saji < SAJI_MINIMUM_MENIT:
        kurang = SAJI_MINIMUM_MENIT - total_saji
        ruang_makan = max(0, int((jam_pulang - jam_pesan).total_seconds() // 60) - total_saji)
        tambah = min(kurang, ruang_makan)
        antre += tambah // 2
        antar += tambah - tambah // 2
        total_saji = antre + masak + antar

    jam_saji = jam_pesan + timedelta(minutes=total_saji)
    sisa_makan = int((jam_pulang - jam_saji).total_seconds() // 60)
    # Anggaran masak: sisa waktu dari pesan sampai pulang, dikurangi antre dan antar.
    # Kelas menu yang muat di anggaran ini dijamin tersaji sebelum tamu pulang.
    sisa_masak = int((jam_pulang - jam_pesan).total_seconds() // 60) - antre - antar

    return {
        "jam_pesan": jam_pesan,
        "jam_saji": jam_saji,
        "antre_dapur_menit": antre,
        "masak_menit": masak,
        "antar_menit": antar,
        "sisa_makan_menit": max(MIN_MAKAN_USIA_SIMPAN, sisa_makan),
        "sisa_masak_menit": max(0, sisa_masak),
    }


# ---------------------------------------------------------------------------
# Tugas 4: komposisi pesanan dan porsi
# ---------------------------------------------------------------------------


def hitung_porsi_bakakak(jumlah_orang: int) -> int:
    """PIC Q32: satu ekor bakakak untuk 3-4 orang."""
    return max(1, math.ceil(jumlah_orang / PORSI_ORANG_PER_EKOR_BAKAKAK))


def hitung_porsi_nila(jumlah_orang: int) -> int:
    """PIC Q32: satu ekor nila untuk 2-3 orang."""
    return max(1, math.ceil(jumlah_orang / PORSI_ORANG_PER_EKOR_NILA))


def _porsi_lauk_lain(jumlah_orang: int) -> int:
    return max(1, round(jumlah_orang * PORSI_LAUK_LAIN_PER_ORANG))


def _bagi_porsi_nila(rnd: random.Random, dipilih: list[str], total_ekor: int) -> dict[str, int]:
    """Bagi total ekor nila ke varian yang terpilih.

    Total ekor per pesanan tetap ``ceil(orang/2.5)`` seperti PIC Q32, bukan dikali
    jumlah varian. Bila hanya satu varian terpilih, varian itu menerima seluruh porsi.
    """
    if total_ekor <= 0 or not dipilih:
        return {}
    rnd.shuffle(dipilih)
    terpilih = dipilih[:total_ekor]
    hasil = {nama: 1 for nama in terpilih}
    sisa = total_ekor - len(terpilih)
    i = 0
    while sisa > 0:
        hasil[terpilih[i % len(terpilih)]] += 1
        sisa -= 1
        i += 1
    return hasil


def _pilih_berbobot(rnd: random.Random, bobot: dict) -> str:
    total = sum(bobot.values())
    undian = rnd.uniform(0, total)
    kumulatif = 0.0
    for kunci, nilai in bobot.items():
        kumulatif += nilai
        if undian <= kumulatif:
            return kunci
    return list(bobot)[-1]  # pragma: no cover - pembulatan float


def pilih_varian(
    rnd: random.Random,
    menu_item: dict,
    jumlah_orang: int,
    paksa: str | None = None,
) -> tuple[str, int]:
    varian = menu_item["varian"]
    if len(varian) == 1:
        return varian[0]
    nama_varian = [v[0] for v in varian]
    if paksa in nama_varian:
        return varian[nama_varian.index(paksa)]
    if "Es" in nama_varian:
        pilih = "Es" if rnd.random() < PELUANG_LEMON_TEA_ES else "Panas"
        return varian[nama_varian.index(pilih)]
    if "Besar" in nama_varian and jumlah_orang >= 4 and rnd.random() < PELUANG_BAKAKAK_UKURAN_BESAR:
        return varian[nama_varian.index("Besar")]
    return varian[0]


def _jumlah_minuman(rnd: random.Random) -> int:
    pilihan = {k: v for k, v in PORSI_MINUMAN.items()}
    return int(_pilih_berbobot(rnd, pilihan))


def isi_pesanan(
    rnd: random.Random,
    menu: list[dict],
    jumlah_orang: int,
    kelas_muat: set[str],
    bagian: str = "utama",
) -> dict[tuple[str, str], dict]:
    """Komposisi satu pesanan: dict ``(kode_menu, nama_varian) -> item``."""
    indeks = {m["nama"]: m for m in menu}
    muat = {m["nama"] for m in menu if m["kelas"] in kelas_muat}
    pesanan: dict[tuple[str, str], dict] = {}

    def tambah(nama: str, jumlah: int, paksa_varian: str | None = None) -> bool:
        m = indeks.get(nama)
        if m is None or m["nama"] not in muat:
            return False
        nama_varian, harga = pilih_varian(rnd, m, jumlah_orang, paksa_varian)
        kunci = (m["kode"], nama_varian)
        if kunci in pesanan:
            pesanan[kunci]["jumlah"] += jumlah
        else:
            pesanan[kunci] = {
                "kode_menu": m["kode"],
                "nama_menu": m["nama"],
                "nama_varian": nama_varian,
                "harga_satuan": harga,
                "jumlah": jumlah,
                "kategori": m["kategori"],
                "kelas": m["kelas"],
                "sering_habis": m["sering_habis"],
            }
        return True

    susulan = bagian != "utama"
    ada_lama = "lama" in kelas_muat
    ada_bakakak = False

    # 1. Protein utama hanya pada pesanan pertama. Pesanan susulan 20-40 menit kemudian
    #    adalah putaran kedua: minuman, camilan, nasi tambahan. [DEV]
    if ada_lama and not susulan and rnd.random() < PELUANG_BAKAKAK_PER_PESANAN:
        ada_bakakak = tambah(BAKAKAK, hitung_porsi_bakakak(jumlah_orang))
    if ada_lama and not susulan:
        dipilih_nila = [
            nama for nama in DAFTAR_NILA if rnd.random() < PELUANG_MENU_PIC.get(nama, PELUANG_NILA_GORENG)
        ]
        for nama, ekor in _bagi_porsi_nila(rnd, dipilih_nila, hitung_porsi_nila(jumlah_orang)).items():
            tambah(nama, ekor)
        if rnd.random() < PELUANG_MENU_PIC["Cobek Belut"]:
            tambah("Cobek Belut", _porsi_lauk_lain(jumlah_orang))
        # Paling banyak satu lauk tambahan di luar bakakak dan nila. Tanpa batas ini
        # satu grup 6 orang bisa memesan empat lauk protein sekaligus, dan total
        # belanja melampaui angka PIC 31 bila porsi lauk tidak dibatasi.
        if rnd.random() < PELUANG_LAUK_TAMBAHAN:
            tambah(_pilih_berbobot(rnd, PELUANG_LAUK_LAIN), _porsi_lauk_lain(jumlah_orang))

    # 2. Karbohidrat, sambel, karedok. Peluang naik bila ada bakakak (PIC 20).
    if rnd.random() < PELUANG_NASI:
        tambah(_pilih_berbobot(rnd, {DAFTAR_NASI[0]: 3, DAFTAR_NASI[1]: 1}), min(10, jumlah_orang))
    peluang_sambel = PELUANG_SAMBEL_BERSAMA_BAKAKAK if ada_bakakak else PELUANG_SAMBEL
    if rnd.random() < peluang_sambel:
        tambah(rnd.choice(DAFTAR_SAMBEL), 1)
    peluang_karedok = PELUANG_KAREDOK_BERSAMA_BAKAKAK if ada_bakakak else PELUANG_MENU_PIC["Karedok"]
    if rnd.random() < peluang_karedok:
        tambah("Karedok", max(1, round(jumlah_orang * PORSI_SAYUR_LAUK)))

    # 3. Sayur, lauk pelengkap, gorengan, cemilan.
    if rnd.random() < PELUANG_SAYUR:
        tambah(rnd.choice(DAFTAR_SAYUR), max(1, round(jumlah_orang * PORSI_SAYUR)))
    if rnd.random() < PELUANG_LAUK_PELENGKAP:
        tambah(rnd.choice(DAFTAR_PELENGKAP), max(1, round(jumlah_orang * PORSI_LAUK_PELENGKAP)))
    if rnd.random() < (PELUANG_SUSULAN_GORENGAN if susulan else PELUANG_GORENGAN):
        tambah(rnd.choice(DAFTAR_GORENGAN), max(1, round(jumlah_orang * PORSI_GORENGAN)))
    if rnd.random() < (PELUANG_SUSULAN_CEMILAN if susulan else PELUANG_CEMILAN):
        tambah(rnd.choice(DAFTAR_CEMILAN), 1)
    if susulan and rnd.random() < PELUANG_SUSULAN_NASI:
        tambah(DAFTAR_NASI[0], max(1, round(jumlah_orang * PORSI_SUSULAN_NASI)))

    # 4. Minuman: 0/1/2 gelas per orang, lalu diagregasi per menu. Pesanan susulan
    #    hanya menambah gelas untuk sebagian orang, bukan seluruh grup lagi. [DEV]
    tersedia_minuman = [m["nama"] for m in menu if m["kategori"] == "minuman" and m["nama"] in muat]
    bobot_minuman = {n: w for n, w in BOBOT_MINUMAN.items() if n in tersedia_minuman}
    lain = [n for n in tersedia_minuman if n not in BOBOT_MINUMAN]
    peminum = max(1, math.ceil(jumlah_orang * PORSI_SUSULAN_MINUMAN)) if susulan else jumlah_orang
    for _ in range(peminum):
        for _ in range(_jumlah_minuman(rnd)):
            if lain and rnd.random() < PELUANG_MINUMAN_LAIN:
                tambah(rnd.choice(lain), 1)
            elif bobot_minuman:
                tambah(_pilih_berbobot(rnd, bobot_minuman), 1)

    # 5. Pesanan tidak boleh kosong dan pesanan pertama wajib punya makanan.
    if not pesanan:
        tambah(DAFTAR_NASI[0], min(10, jumlah_orang))
    if not any(item["kategori"] == "makanan" for item in pesanan.values()):
        tambah(DAFTAR_NASI[0], min(10, jumlah_orang))
    return pesanan


def hitung_frekuensi(order_items: list[dict]) -> dict[str, int]:
    """Frekuensi pesanan per nama menu, urut menurun lalu nama menaik."""
    hitung: dict[str, int] = {}
    for item in order_items:
        hitung[item["nama_menu"]] = hitung.get(item["nama_menu"], 0) + 1
    return dict(sorted(hitung.items(), key=lambda pasang: (-pasang[1], pasang[0])))


# ---------------------------------------------------------------------------
# Tugas 5 dan perakitan: pesanan, tagihan, pembayaran
# ---------------------------------------------------------------------------


def _iso(waktu) -> str:
    return waktu.strftime(FORMAT_WAKTU) if waktu else ""


def _tulis_csv(path: Path, baris: list[dict], kolom: tuple[str, ...]) -> None:
    def sel(isi: dict, kunci: str):
        nilai = isi.get(kunci)
        if nilai is None:
            return ""
        if isinstance(nilai, datetime):
            return nilai.strftime(FORMAT_WAKTU)
        return nilai

    with Path(path).open("w", newline="", encoding="utf-8") as berkas:
        penulis = csv.DictWriter(berkas, fieldnames=list(kolom), extrasaction="ignore")
        penulis.writeheader()
        for isi in baris:
            penulis.writerow({k: sel(isi, k) for k in kolom})


def _bangun_order(
    rnd: random.Random,
    kunjungan: dict,
    menu: list[dict],
    rencana: dict,
    kelas_muat: set[str],
    urutan: int,
    bagian: str = "utama",
) -> tuple[dict, list[dict]]:
    """Satu pesanan beserta itemnya, mengikuti jalur status pada skema."""
    jam_pesan = rencana["jam_pesan"]
    masuk_dapur = jam_pesan + timedelta(minutes=rnd.randint(*JEDA_MASUK_DAPUR_MENIT))
    dimasak = jam_pesan + timedelta(minutes=rencana["antre_dapur_menit"])
    if dimasak < masuk_dapur:  # pragma: no cover - antre dapur minimal 3 menit
        dimasak = masuk_dapur
    siap = dimasak + timedelta(minutes=rencana["masak_menit"])
    disajikan = rencana["jam_saji"]

    order_id = f"O{urutan:06d}"
    komposisi = isi_pesanan(rnd, menu, kunjungan["jumlah_orang"], kelas_muat, bagian=bagian)

    items: list[dict] = []
    for (kode, nama_varian), isi in komposisi.items():
        sering_habis = isi["sering_habis"]
        peluang_batal = (
            PELUANG_ITEM_BATAL_SERING_HABIS if sering_habis else PELUANG_ITEM_BATAL
        )
        dibatalkan = rnd.random() < peluang_batal
        waktu_batal = None
        waktu_disampaikan = None
        alasan_batal = ""
        if dibatalkan:
            jendela = max(0, int((masuk_dapur - jam_pesan).total_seconds()))
            waktu_batal = jam_pesan + timedelta(seconds=rnd.randint(0, jendela))
            waktu_disampaikan = waktu_batal + timedelta(minutes=rnd.randint(1, 3))
            alasan_batal = ALASAN_BATAL_HABIS if sering_habis else ALASAN_BATAL_UBAH
        items.append(
            {
                "order_id": order_id,
                "kode_menu": kode,
                "nama_menu": isi["nama_menu"],
                "nama_varian": nama_varian,
                "harga_satuan": isi["harga_satuan"],
                "jumlah": isi["jumlah"],
                "dibatalkan": "true" if dibatalkan else "false",
                "alasan_batal": alasan_batal,
                "waktu_batal": waktu_batal,
                "waktu_disampaikan": waktu_disampaikan,
                "waktu_masuk_dapur": masuk_dapur,  # kunci bantu, tidak masuk CSV
                "kategori": isi["kategori"],
            }
        )

    # Pesanan pertama wajib menyisakan minimal satu makanan yang tidak dibatalkan.
    if bagian == "utama" and not any(
        i["dibatalkan"] == "false" and i["kategori"] == "makanan" for i in items
    ):
        kandidat = [i for i in items if i["kategori"] == "makanan"] or items
        for i in kandidat:
            i["dibatalkan"] = "false"
            i["alasan_batal"] = ""
            i["waktu_batal"] = None
            i["waktu_disampaikan"] = None
            if i["kategori"] == "makanan":
                break

    semua_batal = all(i["dibatalkan"] == "true" for i in items)
    waktu_batal_order = (
        max((i["waktu_batal"] for i in items if i["waktu_batal"]), default=masuk_dapur)
        if semua_batal
        else None
    )
    order = {
        "order_id": order_id,
        "visit_id": kunjungan["visit_id"],
        "sumber": _pilih_berbobot(rnd, SUMBER),
        "status": "dibatalkan" if semua_batal else "disajikan",
        "catatan": "",
        "waktu_pesan": jam_pesan,
        "waktu_masuk_dapur": masuk_dapur,
        "waktu_dimasak": dimasak,
        "waktu_siap": siap,
        "waktu_disajikan": None if semua_batal else disajikan,
        "waktu_batal": waktu_batal_order,
        "alasan_batal": "Semua menu dibatalkan" if semua_batal else "",
    }
    for item in items:
        item["waktu_masuk_dapur"] = masuk_dapur
    return order, items


def _bagi_tagihan(
    rnd: random.Random,
    total: int,
    jumlah_orang: int,
    item_sah: list[dict],
) -> list[list[dict]]:
    """Bagi item menjadi beberapa bagian pembayaran sesuai ``metode_split``."""
    metode_split = _pilih_berbobot(rnd, SPLIT)
    if metode_split == "tidak_dibagi" or total <= 0:
        return [item_sah]
    if metode_split == "bagi_rata":
        bagian = min(30, max(2, jumlah_orang))
        bagian = min(bagian, max(1, total))
        hasil: list[list[dict]] = [[] for _ in range(bagian)]
        for i, item in enumerate(item_sah):
            hasil[i % bagian].append(item)
        return [h for h in hasil if h]
    # per_item: satu bagian per kelompok item, maksimal sebanyak orang.
    bagian = min(30, max(1, min(len(item_sah), jumlah_orang)))
    hasil = [[] for _ in range(bagian)]
    for i, item in enumerate(item_sah):
        hasil[i % bagian].append(item)
    return [h for h in hasil if h]


def _subtotal(item: dict) -> int:
    return int(item["harga_satuan"]) * int(item["jumlah"])


def bangun_pesanan(kunjungan: list[dict], menu: list[dict], seed: int) -> dict:
    """Seluruh orders, order_items, bills, payments untuk satu himpunan kunjungan."""
    rnd = random.Random(seed)
    orders: list[dict] = []
    order_items: list[dict] = []
    bills: list[dict] = []
    payments: list[dict] = []
    urut_order = 0
    urut_bill = 0
    urut_bayar = 0
    nomor_harian: dict[str, int] = {}

    for k in kunjungan:
        item_kunjungan: list[dict] = []
        order_kunjungan: list[dict] = []

        rencana = rencana_waktu(k["jam_duduk"], k["jam_pulang"], k["jam_sibuk"], rnd)
        kelas_muat = kelas_yang_muat(rencana["sisa_masak_menit"])
        urut_order += 1
        order, items = _bangun_order(rnd, k, menu, rencana, kelas_muat, urut_order, "utama")
        orders.append(order)
        order_kunjungan.append(order)
        item_kunjungan.extend(items)

        if rnd.random() < PELUANG_PESAN_LAGI:
            # JEDA_PESAN_LAGI_MENIT diukur dari waktu pesan pertama, bukan dari waktu saji.
            # Diukur dari waktu saji, rentang 20-40 menit tidak akan pernah muat dalam
            # duduk 30-60 menit (sudah diuji: 0 dari 3000 kunjungan).
            jeda = rnd.randint(*JEDA_PESAN_LAGI_MENIT)
            mulai_lagi = order["waktu_pesan"] + timedelta(minutes=jeda)
            # Waktu makan minimal dihitung dari hidangan susulan yang tersaji, bukan dari
            # waktu pesannya, supaya tamu tetap punya MIN_MAKAN_MENIT sebelum pulang.
            if (k["jam_pulang"] - mulai_lagi) >= timedelta(
                minutes=MIN_RANTAI_SUSULAN_MENIT + MIN_MAKAN_MENIT
            ):
                rencana2 = rencana_waktu(
                    mulai_lagi,
                    k["jam_pulang"],
                    k["jam_sibuk"],
                    rnd,
                    masak_wajib=MASAK_KELAS["cepat"],
                    jeda_pesan_wajib=0,
                )
                kelas2 = kelas_yang_muat(rencana2["sisa_masak_menit"])
                urut_order += 1
                order2, items2 = _bangun_order(
                    rnd, k, menu, rencana2, kelas2, urut_order, "susulan"
                )
                orders.append(order2)
                order_kunjungan.append(order2)
                item_kunjungan.extend(items2)

        order_items.extend(item_kunjungan)

        item_sah = [i for i in item_kunjungan if i["dibatalkan"] == "false"]
        total = sum(_subtotal(i) for i in item_sah)
        if total <= 0:  # pragma: no cover - pesanan pertama selalu menyisakan makanan
            continue

        terakhir = max(
            (o["waktu_disajikan"] for o in order_kunjungan if o["waktu_disajikan"]),
            default=k["jam_pulang"],
        )
        jeda_tagihan = rnd.randint(*JEDA_TAGIHAN_MENIT)
        waktu_dibuat = min(terakhir + timedelta(minutes=jeda_tagihan), k["jam_pulang"])

        kelompok = _bagi_tagihan(rnd, total, k["jumlah_orang"], item_sah)
        if sum(sum(_subtotal(i) for i in grup) for grup in kelompok) != total:  # pragma: no cover
            kelompok = [item_sah]
        metode_split = (
            "tidak_dibagi"
            if len(kelompok) == 1
            else _pilih_berbobot(rnd, {"bagi_rata": 50, "per_item": 50})
        )

        urut_bill += 1
        bill_id = f"B{urut_bill:06d}"
        tanggal_kunci = k["tanggal"]
        nomor_harian[tanggal_kunci] = nomor_harian.get(tanggal_kunci, 0) + 1
        nomor = f"INV-{tanggal_kunci.replace('-', '')}-{nomor_harian[tanggal_kunci]:04d}"

        bagian_bayar: list[dict] = []
        waktu_terakhir = waktu_dibuat
        for indeks, grup in enumerate(kelompok, start=1):
            jumlah = sum(_subtotal(i) for i in grup)
            if jumlah <= 0:  # pragma: no cover
                continue
            metode = _pilih_berbobot(rnd, METODE)
            lokasi = "kasir" if metode == "tunai_kasir" else _pilih_berbobot(rnd, LOKASI_QRIS)
            if waktu_terakhir < k["jam_pulang"]:
                langkah = rnd.randint(*JEDA_BAYAR_MENIT)
            else:
                langkah = 0
            waktu_terakhir = min(waktu_terakhir + timedelta(minutes=langkah), k["jam_pulang"])
            bagian_bayar.append(
                {
                    "bagian_ke": indeks,
                    "jumlah": jumlah,
                    "metode": metode,
                    "lokasi": lokasi,
                    "waktu_bayar": waktu_terakhir,
                }
            )

        # QRIS gagal dulu: satu baris dibatalkan sebelum baris berhasil.
        baris_bayar: list[dict] = []
        for bagian in bagian_bayar:
            if bagian["metode"] == "qris_simulasi" and rnd.random() < PELUANG_QRIS_GAGAL_DULU:
                urut_bayar += 1
                baris_bayar.append(
                    {
                        "payment_id": f"P{urut_bayar:06d}",
                        "bill_id": bill_id,
                        "bagian_ke": bagian["bagian_ke"],
                        "jumlah": bagian["jumlah"],
                        "metode": bagian["metode"],
                        "lokasi": bagian["lokasi"],
                        "simulasi": "true",
                        "status": "dibatalkan",
                        "waktu_bayar": "",
                    }
                )
            urut_bayar += 1
            baris_bayar.append(
                {
                    "payment_id": f"P{urut_bayar:06d}",
                    "bill_id": bill_id,
                    "bagian_ke": bagian["bagian_ke"],
                    "jumlah": bagian["jumlah"],
                    "metode": bagian["metode"],
                    "lokasi": bagian["lokasi"],
                    "simulasi": "true",
                    "status": "berhasil",
                    "waktu_bayar": bagian["waktu_bayar"],
                }
            )
        payments.extend(baris_bayar)
        lunas = max(b["waktu_bayar"] for b in bagian_bayar) if bagian_bayar else waktu_dibuat

        bills.append(
            {
                "bill_id": bill_id,
                "visit_id": k["visit_id"],
                "nomor": nomor,
                "total": total,
                "metode_split": metode_split,
                "jumlah_bagian": len(kelompok),
                "status": "lunas",
                "waktu_dibuat": waktu_dibuat,
                "waktu_lunas": lunas,
            }
        )

    return {
        "orders": orders,
        "order_items": order_items,
        "bills": bills,
        "payments": payments,
        "kunjungan": kunjungan,
    }


def _ringkasan(hasil: dict, seed: int) -> dict:
    orders = hasil["orders"]
    order_items = hasil["order_items"]
    bills = hasil["bills"]
    kunjungan = hasil["kunjungan"]

    saji = [
        (o["waktu_disajikan"] - o["waktu_pesan"]).total_seconds() / 60
        for o in orders
        if o["waktu_disajikan"]
    ]
    saji_terakhir: dict[str, datetime] = {}
    for o in orders:
        if not o["waktu_disajikan"]:
            continue
        sebelumnya = saji_terakhir.get(o["visit_id"])
        if sebelumnya is None or o["waktu_disajikan"] > sebelumnya:
            saji_terakhir[o["visit_id"]] = o["waktu_disajikan"]
    makan = [
        (k["jam_pulang"] - saji_terakhir[k["visit_id"]]).total_seconds() / 60
        for k in kunjungan
        if k["visit_id"] in saji_terakhir
    ]

    lama_duduk = [(k["jam_pulang"] - k["jam_duduk"]).total_seconds() / 60 for k in kunjungan]
    total_belanja = sorted(b["total"] for b in bills)
    lima_teratas = [[nama, jumlah] for nama, jumlah in list(hitung_frekuensi(order_items).items())[:5]]

    return {
        "seed": seed,
        "jumlah_kunjungan": len(kunjungan),
        "jumlah_pesanan": len(orders),
        "jumlah_item": len(order_items),
        "rata_saji_menit": round(statistics.fmean(saji), 2) if saji else 0.0,
        "rata_makan_menit": round(statistics.fmean(makan), 2) if makan else 0.0,
        "lima_teratas": lima_teratas,
        "tanggal_merah": sorted({k["tanggal"] for k in kunjungan if k["tanggal_merah"]}),
        "total_belanja": {
            "median": int(statistics.median(total_belanja)) if total_belanja else 0,
            "maks": max(total_belanja) if total_belanja else 0,
            "di_atas_1_juta": sum(1 for t in total_belanja if t > 1_000_000),
        },
        "rata_lama_duduk_data": round(statistics.fmean(lama_duduk), 2) if lama_duduk else 0.0,
        "rata_lama_duduk_lama": RATA_LAMA_DUDUK_LAMA,
    }


def jalankan_generate(folder: Path, seed: int = 2026, keluaran: Path | None = None) -> dict:
    """Bangun data pesanan dari ``folder``, tulis CSV dan ringkasan, kembalikan isinya."""
    folder = Path(folder)
    tujuan = Path(keluaran) if keluaran is not None else FOLDER_KELUARAN
    kunjungan = baca_kunjungan(folder)
    menu = baca_menu(PATH_MENU)
    hasil = bangun_pesanan(kunjungan, menu, seed)

    tujuan.mkdir(parents=True, exist_ok=True)
    _tulis_csv(tujuan / "orders.csv", hasil["orders"], KOLOM_ORDERS)
    _tulis_csv(tujuan / "order_items.csv", hasil["order_items"], KOLOM_ORDER_ITEMS)
    _tulis_csv(tujuan / "bills.csv", hasil["bills"], KOLOM_BILLS)
    _tulis_csv(tujuan / "payments.csv", hasil["payments"], KOLOM_PAYMENTS)

    ringkasan = _ringkasan(hasil, seed)
    (tujuan / "ringkasan_pesanan.json").write_text(
        json.dumps(ringkasan, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    hasil["ringkasan"] = ringkasan
    return hasil


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Bangun data pesanan sintetis.")
    parser.add_argument("--seed", type=int, default=2026)
    parser.add_argument("--folder", type=Path, default=FOLDER_DATA)
    parser.add_argument("--keluaran", type=Path, default=FOLDER_KELUARAN)
    args = parser.parse_args(argv)

    hasil = jalankan_generate(args.folder, args.seed, args.keluaran)
    ringkasan = hasil["ringkasan"]
    print(f"kunjungan   : {ringkasan['jumlah_kunjungan']}")
    print(f"pesanan     : {ringkasan['jumlah_pesanan']}")
    print(f"item        : {ringkasan['jumlah_item']}")
    print(f"tagihan     : {len(hasil['bills'])}")
    print(f"pembayaran  : {len(hasil['payments'])}")
    print(f"rata saji   : {ringkasan['rata_saji_menit']} menit")
    print(f"rata makan  : {ringkasan['rata_makan_menit']} menit")
    print(f"lima teratas: {ringkasan['lima_teratas']}")
    print(f"keluaran    : {args.keluaran}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
