"""Validasi 15 aturan data pesanan sintetis.

Berkas ini berdiri sendiri: membaca empat CSV dari sebuah folder, ditambah data
kunjungan, ``menu.csv`` assistant, dan daftar libur nasional repo.
Tidak mengimpor ``generate_pesanan``.

Pemakaian::

    python ml/scripts/validasi_pesanan.py
    python ml/scripts/validasi_pesanan.py --folder ml/data/sintetis/pesanan
    python ml/scripts/validasi_pesanan.py --folder ml/tests/fixtures/validasi/bersih

Keluaran: satu baris ``LULUS`` atau ``GAGAL`` per aturan, lalu ringkasan
``N lulus, M gagal``. Kode keluar 1 bila ada aturan yang gagal.

Sumber yang dipakai bila tidak diberikan lewat argumen: ``visits.csv``,
``menu.csv``, dan ``libur-nasional.js`` di dalam folder yang divalidasi lebih
dulu, lalu berkas bawaan repo.
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import re
import subprocess
import sys
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

# ---------------------------------------------------------------------------
# PAPAN SETELAN
# ---------------------------------------------------------------------------
ROOT = Path(__file__).resolve().parents[2]

FOLDER_BAKU = ROOT / "ml" / "data" / "sintetis" / "pesanan"  # [REPO]
KUNJUNGAN_BAKU = ROOT / "ml" / "data" / "sintetis" / "visits.csv"  # [RAIHAN]
MENU_BAKU = ROOT / "ml" / "assistant" / "data" / "menu.csv"  # [MENU]
LIBUR_BAKU = ROOT / "api" / "src" / "config" / "libur-nasional.js"  # [REPO]

ZONA_WAKTU = timezone(timedelta(hours=7))  # [REPO] +07:00

# Kolom kontrak CSV. Diperiksa saat berkas dibaca.
KOLOM = {
    "orders": [
        "order_id", "visit_id", "sumber", "status", "catatan",
        "waktu_pesan", "waktu_masuk_dapur", "waktu_dimasak", "waktu_siap",
        "waktu_disajikan", "waktu_batal", "alasan_batal",
    ],
    "order_items": [
        "order_id", "kode_menu", "nama_menu", "nama_varian", "harga_satuan",
        "jumlah", "dibatalkan", "alasan_batal", "waktu_batal", "waktu_disampaikan",
    ],
    "bills": [
        "bill_id", "visit_id", "nomor", "total", "metode_split", "jumlah_bagian",
        "status", "waktu_dibuat", "waktu_lunas",
    ],
    "payments": [
        "payment_id", "bill_id", "bagian_ke", "jumlah", "metode", "lokasi",
        "simulasi", "status", "waktu_bayar",
    ],
}

# Aturan 4 dan 5: lima menu PIC nomor 19 dan juara PIC nomor 1.
LIMA_MENU_PIC = (  # [PIC] 19
    "Bakakak Ayam Kampung",
    "Nila Bakar",
    "Cobek Belut",
    "Karedok",
    "Nila Cobek",
)
MENU_JUARA = "Bakakak Ayam Kampung"  # [PIC] 1
KATEGORI_PERINGKAT = "makanan"  # [MENU]
NASI_DIKECUALIKAN = "Nasi"  # [DEV] nasi dipesan hampir semua grup sehingga bukan pembanding lauk
KATEGORI_LAUK_PENDAMPING = {"nasi": "nasi", "sambel": "sambel", "karedok": "karedok"}

# Aturan 6: rentang rasio pasangan Bakakak.
PASANGAN_BAKAKAK = (  # [PIC] 20
    ("nasi", 0.7, 1.0),
    ("sambel", 0.6, 1.0),
    ("karedok", 0.4, 0.8),
)

# Aturan 7 dan 8: rentang waktu layanan.
RENTANG_SAJI_MENIT = (15, 60)  # [PIC] 40
RENTANG_MASAK_MENIT = (10, 20)  # [PIC] 33

# Aturan 9: porsi keluarga.
PEMBAGI_PORSI_BAKAKAK = 3.5  # [PIC] 32
PEMBAGI_PORSI_NILA = 2.5  # [PIC] 32
AWALAN_BAKAKAK = "Bakakak"
AWALAN_NILA = "Nila"

# Aturan 11: rentang nilai kolom item.
RENTANG_JUMLAH = (1, 10_000)  # [REPO]
RENTANG_HARGA_SATUAN = (1, 1_000_000)  # [REPO]

# Aturan 13 dan 14.
POLA_KODE_MENU = re.compile(r"^[A-Z]\d{2}$")  # [MENU] M01..M25, S01..S03, C01..C02, G01..G04, D01..D19
POLA_TANGGAL_LIBUR = re.compile(r"'(\d{4}-\d{2}-\d{2})'\s*:\s*'([^']*)'")  # [REPO] bentuk libur-nasional.js
NAMA_BERKAS_RINGKASAN = "ringkasan_pesanan.json"  # [REPO]

ZONA_TANPA_OFFSET = ZONA_WAKTU
TOLERANSI_PORSI = 1e-9

# Daftar aturan: nomor, judul, batas. Aturan 16 sengaja tidak ada (PIC Q38).
ATURAN = (
    (1, "Setiap kunjungan duduk punya pesanan", "0"),
    (2, "Tidak ada pesanan disajikan setelah tamu pulang", "0"),
    (3, "Pesanan pertama memuat minimal satu makanan", "0"),
    (4, "Lima menu PIC menempati peringkat 1-5", "tepat"),
    (5, "Bakakak peringkat 1", "tepat"),
    (6, "Pasangan Bakakak: nasi 0.7-1.0, sambel 0.6-1.0, karedok 0.4-0.8", "rentang"),
    (7, "Waktu saji 15-60 menit", "rentang"),
    (8, "Waktu masak 10-20 menit", "rentang"),
    (9, "Porsi bakakak = ceil(orang/3.5), nila = ceil(orang/2.5)", "tepat"),
    (10, "Harga item sama dengan menu.csv assistant", "0 selisih"),
    (11, "jumlah 1-10.000, harga_satuan 1-1.000.000", "rentang"),
    (12, "Tidak ada grup hanya minuman di pesanan pertama", "0"),
    (13, "Tanggal merah di rentang data tertandai", "2 tanggal"),
    (14, "Setiap kode_menu ada di menu.csv", "0 gagal"),
    (15, "order_items bisa dikelompokkan per order_id untuk aturan asosiasi", "0 pesanan tanpa item"),
)


# ---------------------------------------------------------------------------
# Pembacaan berkas
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class Hasil:
    """Hasil satu aturan."""

    nomor: int
    judul: str
    lulus: bool
    rincian: str


def baca_csv(path: Path, kunci: str) -> list[dict[str, str]]:
    """Baca satu CSV kontrak dan pastikan kolomnya lengkap."""
    path = Path(path)
    if not path.exists():
        raise FileNotFoundError(f"berkas {kunci} tidak ada: {path}")
    with path.open(newline="", encoding="utf-8") as berkas:
        pembaca = csv.DictReader(berkas)
        kolom = pembaca.fieldnames or []
        hilang = [k for k in KOLOM[kunci] if k not in kolom]
        if hilang:
            raise ValueError(f"{path.name} kehilangan kolom: {', '.join(hilang)}")
        return [dict(baris) for baris in pembaca]


def baca_menu(path: Path) -> dict[str, dict]:
    """Indeks menu.csv: kode -> nama, kategori, harga per varian."""
    path = Path(path)
    if not path.exists():
        raise FileNotFoundError(f"menu.csv tidak ada: {path}")
    indeks: dict[str, dict] = {}
    with path.open(newline="", encoding="utf-8") as berkas:
        for baris in csv.DictReader(berkas):
            harga_varian: dict[str, int] = {}
            varian_harga = (baris.get("varian_harga") or "").strip()
            if varian_harga:
                for potong in varian_harga.split(";"):
                    nama, _, harga = potong.partition("=")
                    if nama.strip() and harga.strip():
                        harga_varian[nama.strip()] = int(float(harga))
            harga_tunggal = (baris.get("harga") or "").strip()
            if harga_tunggal:
                harga_varian.setdefault("Reguler", int(float(harga_tunggal)))
            indeks[baris["id"].strip()] = {
                "kode": baris["id"].strip(),
                "nama": baris["nama"].strip(),
                "kategori": baris["kategori"].strip(),
                "harga": harga_varian,
            }
    return indeks


def baca_kunjungan(path: Path) -> dict[str, dict]:
    """Indeks kunjungan: visit_id -> tanggal, orang, jam pulang, duduk."""
    path = Path(path)
    if not path.exists():
        raise FileNotFoundError(f"visits.csv tidak ada: {path}")
    indeks: dict[str, dict] = {}
    with path.open(newline="", encoding="utf-8") as berkas:
        for baris in csv.DictReader(berkas):
            duduk = (
                (baris.get("attendance_status") or "").strip() == "attended"
                and bool((baris.get("seating_start_time") or "").strip())
            )
            indeks[baris["visit_id"].strip()] = {
                "visit_id": baris["visit_id"].strip(),
                "tanggal": (baris.get("visit_date") or "").strip(),
                "jumlah_orang": int(float(baris.get("group_size") or 0)),
                "jam_pulang": baca_waktu(baris.get("departure_time")),
                "duduk": duduk,
            }
    return indeks


def baca_libur_nasional(path: Path) -> dict[str, str]:
    """Baca daftar libur nasional dari ``libur-nasional.js``.

    Berkas dibaca apa adanya lalu dicocokkan dengan pola pasangan
    ``'YYYY-MM-DD': 'Nama'``, jadi daftar libur tidak disalin ke skrip ini.
    Bila berkas belum ada di branch ini, dipakai versi dari ``main``.
    """
    path = Path(path)
    teks: str | None = None
    if path.exists():
        teks = path.read_text(encoding="utf-8")
    else:
        try:
            relatif = path.resolve().relative_to(ROOT).as_posix()
        except ValueError:
            relatif = None
        if relatif:
            hasil = subprocess.run(
                ["git", "-C", str(ROOT), "show", f"main:{relatif}"],
                capture_output=True,
                text=True,
                check=False,
            )
            if hasil.returncode == 0:
                teks = hasil.stdout
    if teks is None:
        raise RuntimeError(
            f"daftar libur nasional tidak terbaca: {path}. "
            "Berkas ini ada di branch main (api/src/config/libur-nasional.js)."
        )
    return dict(POLA_TANGGAL_LIBUR.findall(teks))


def baca_waktu(teks: str | None) -> datetime | None:
    """Parse waktu ISO 8601. Waktu tanpa offset dianggap +07:00."""
    teks = (teks or "").strip()
    if not teks:
        return None
    try:
        waktu = datetime.fromisoformat(teks.replace("Z", "+00:00"))
    except ValueError:
        return None
    if waktu.tzinfo is None:
        waktu = waktu.replace(tzinfo=ZONA_TANPA_OFFSET)
    return waktu


def baca_tanggal(teks: str | None) -> date | None:
    """Ambil bagian tanggal dari waktu ISO 8601 atau dari ``YYYY-MM-DD``."""
    teks = (teks or "").strip()
    if not teks:
        return None
    try:
        return date.fromisoformat(teks[:10])
    except ValueError:
        return None


def _ke_int(teks: str | None) -> int | None:
    """Parse bilangan bulat dari CSV; None bila kosong atau bukan angka."""
    teks = (teks or "").strip()
    if not teks:
        return None
    try:
        return int(float(teks))
    except ValueError:
        return None


def _menit(delta: timedelta) -> float:
    return round(delta.total_seconds() / 60.0, 2)


def _cuplikan(nilai: list[str], batas: int = 5) -> str:
    """Potong daftar pelanggaran supaya rincian tetap satu baris pendek."""
    if len(nilai) <= batas:
        return ", ".join(nilai)
    return ", ".join(nilai[:batas]) + f", dan {len(nilai) - batas} lain"


# ---------------------------------------------------------------------------
# Bahan bersama untuk semua aturan
# ---------------------------------------------------------------------------
class Bahan:
    """Data yang sudah dibaca dan diindeks, dipakai bersama 15 aturan."""

    def __init__(self, folder: Path, kunjungan: Path | None, menu: Path | None, libur: Path | None):
        self.folder = Path(folder)
        self.orders = baca_csv(self.folder / "orders.csv", "orders")
        self.order_items = baca_csv(self.folder / "order_items.csv", "order_items")
        self.bills = baca_csv(self.folder / "bills.csv", "bills")
        self.payments = baca_csv(self.folder / "payments.csv", "payments")

        self.path_kunjungan = _pilih(kunjungan, self.folder / "visits.csv", KUNJUNGAN_BAKU)
        self.path_menu = _pilih(menu, self.folder / "menu.csv", MENU_BAKU)
        self.path_libur = _pilih(libur, self.folder / "libur-nasional.js", LIBUR_BAKU)
        self.path_ringkasan = _pilih(None, self.folder / NAMA_BERKAS_RINGKASAN, None)

        self.kunjungan = baca_kunjungan(self.path_kunjungan)
        self.menu = baca_menu(self.path_menu)
        self.menu_per_nama = {info["nama"]: info for info in self.menu.values()}

        self.item_per_order: dict[str, list[dict[str, str]]] = {}
        for item in self.order_items:
            self.item_per_order.setdefault(item["order_id"].strip(), []).append(item)

        self.order_per_id = {o["order_id"].strip(): o for o in self.orders}
        self.visit_per_id = {v["visit_id"]: v for v in self.kunjungan.values()}

    # -- bantu ------------------------------------------------------------
    def info_item(self, item: dict[str, str]) -> dict | None:
        """Info menu untuk satu baris order_items, lewat kode lalu lewat nama."""
        kode = (item.get("kode_menu") or "").strip()
        if kode in self.menu:
            return self.menu[kode]
        return self.menu_per_nama.get((item.get("nama_menu") or "").strip())

    def pesanan_pertama(self) -> dict[str, str]:
        """order_id pesanan pertama tiap kunjungan, urut waktu_pesan lalu order_id."""
        pertama: dict[str, tuple[datetime, str]] = {}
        for order in self.orders:
            visit_id = order["visit_id"].strip()
            waktu = baca_waktu(order.get("waktu_pesan")) or datetime.min.replace(tzinfo=ZONA_WAKTU)
            kunci = (waktu, order["order_id"].strip())
            if visit_id not in pertama or kunci < pertama[visit_id]:
                pertama[visit_id] = kunci
        return {visit_id: order_id for visit_id, (_, order_id) in pertama.items()}

    def frekuensi_laris(self) -> list[tuple[str, int]]:
        """Frekuensi baris order_items per nama menu, tanpa nasi, urut turun.

        Frekuensi dihitung dari jumlah BARIS ``order_items``, bukan jumlah porsi:
        bakakak selalu 1 ekor per pesanan sehingga porsi tidak sebanding popularitas.
        Hanya kategori makanan yang dihitung karena minuman, sambel, dan gorengan
        bukan pembanding lauk. Nasi dikecualikan karena hampir semua grup memesannya.
        """
        hitung: dict[str, int] = {}
        for item in self.order_items:
            info = self.info_item(item)
            if info is None:
                continue
            if info["kategori"] != KATEGORI_PERINGKAT:
                continue
            if info["nama"] == NASI_DIKECUALIKAN:
                continue
            hitung[info["nama"]] = hitung.get(info["nama"], 0) + 1
        return sorted(hitung.items(), key=lambda pasangan: (-pasangan[1], pasangan[0]))

    def tanggal_kunjungan(self) -> set[date]:
        hasil = set()
        for kunjungan in self.kunjungan.values():
            tanggal = baca_tanggal(kunjungan["tanggal"])
            if tanggal is not None:
                hasil.add(tanggal)
        for order in self.orders:
            tanggal = baca_tanggal(order.get("waktu_pesan"))
            if tanggal is not None:
                hasil.add(tanggal)
        return hasil


def _pilih(eksplisit: Path | None, di_folder: Path | None, bawaan: Path | None) -> Path:
    """Urutan pemilihan berkas: argumen, lalu di dalam folder, lalu bawaan repo."""
    if eksplisit is not None:
        return Path(eksplisit)
    if di_folder is not None and Path(di_folder).exists():
        return Path(di_folder)
    if bawaan is None:
        return Path(di_folder) if di_folder is not None else Path()
    return Path(bawaan)


def _porsi(kode_keluarga: str, orang: int) -> int:
    """Porsi sesuai PIC nomor 32 untuk satu keluarga menu."""
    pembagi = PEMBAGI_PORSI_BAKAKAK if kode_keluarga == "bakakak" else PEMBAGI_PORSI_NILA
    return math.ceil(orang / pembagi - TOLERANSI_PORSI)


# ---------------------------------------------------------------------------
# 15 aturan
# ---------------------------------------------------------------------------
def aturan_1(bahan: Bahan) -> tuple[bool, str]:
    """Setiap kunjungan duduk punya pesanan."""
    punya_pesanan = {order["visit_id"].strip() for order in bahan.orders}
    duduk = [k["visit_id"] for k in bahan.kunjungan.values() if k["duduk"]]
    tanpa = sorted(visit_id for visit_id in duduk if visit_id not in punya_pesanan)
    rincian = f"{len(tanpa)} pelanggaran dari {len(duduk)} kunjungan duduk"
    if tanpa:
        rincian += f": {_cuplikan(tanpa)}"
    return not tanpa, rincian


def aturan_2(bahan: Bahan) -> tuple[bool, str]:
    """Tidak ada pesanan disajikan setelah tamu pulang."""
    pelanggaran = []
    untuk_diperiksa = 0
    for order in bahan.orders:
        disajikan = baca_waktu(order.get("waktu_disajikan"))
        if disajikan is None:
            continue
        kunjungan = bahan.visit_per_id.get(order["visit_id"].strip())
        if kunjungan is None or kunjungan["jam_pulang"] is None:
            continue
        untuk_diperiksa += 1
        if disajikan > kunjungan["jam_pulang"]:
            selisih = _menit(disajikan - kunjungan["jam_pulang"])
            pelanggaran.append(f"{order['order_id'].strip()} lewat {selisih} menit")
    rincian = f"{len(pelanggaran)} pelanggaran dari {untuk_diperiksa} pesanan tersaji"
    if pelanggaran:
        rincian += f": {_cuplikan(pelanggaran)}"
    return not pelanggaran, rincian


def aturan_3(bahan: Bahan) -> tuple[bool, str]:
    """Pesanan pertama memuat minimal satu makanan."""
    pelanggaran = []
    pertama = bahan.pesanan_pertama()
    for visit_id, order_id in sorted(pertama.items()):
        item = bahan.item_per_order.get(order_id, [])
        ada_makanan = any(
            (info := bahan.info_item(baris)) is not None and info["kategori"] == "makanan"
            for baris in item
        )
        if not ada_makanan:
            pelanggaran.append(f"{visit_id}/{order_id}")
    rincian = f"{len(pelanggaran)} pelanggaran dari {len(pertama)} pesanan pertama"
    if pelanggaran:
        rincian += f": {_cuplikan(pelanggaran)}"
    return not pelanggaran, rincian


def aturan_4(bahan: Bahan) -> tuple[bool, str]:
    """Lima menu PIC menempati peringkat 1-5."""
    peringkat = bahan.frekuensi_laris()
    lima_teratas = [nama for nama, _ in peringkat[:5]]
    lulus = set(lima_teratas) == set(LIMA_MENU_PIC)
    urutan = ", ".join(f"{i + 1}.{nama} {jumlah}" for i, (nama, jumlah) in enumerate(peringkat[:5]))
    rincian = ("tepat" if lulus else "tidak tepat") + f": {urutan or 'tidak ada data'}"
    return lulus, rincian


def aturan_5(bahan: Bahan) -> tuple[bool, str]:
    """Bakakak peringkat 1."""
    peringkat = bahan.frekuensi_laris()
    if not peringkat:
        return False, "tidak ada baris order_items berkategori makanan"
    juara, jumlah = peringkat[0]
    disputed = peringkat[1] if len(peringkat) > 1 else None
    rincian = f"peringkat 1 = {juara} ({jumlah} baris)"
    if disputed is not None:
        rincian += f", peringkat 2 = {disputed[0]} ({disputed[1]} baris)"
    return juara == MENU_JUARA, rincian


def aturan_6(bahan: Bahan) -> tuple[bool, str]:
    """Pasangan Bakakak dalam rentang PIC nomor 20."""
    dengan_bakakak = [
        order_id
        for order_id, item in bahan.item_per_order.items()
        if any((info := bahan.info_item(baris)) is not None
               and info["nama"].startswith(AWALAN_BAKAKAK)
               for baris in item)
    ]
    if not dengan_bakakak:
        return False, "tidak ada pesanan berisi Bakakak sehingga rasio tidak bisa diukur"

    def punya(order_id: str, jenis: str) -> bool:
        for baris in bahan.item_per_order.get(order_id, []):
            info = bahan.info_item(baris)
            if info is None:
                continue
            if jenis == "nasi" and (info["nama"].startswith("Nasi")
                                    or info["kategori"] == "nasi"):
                return True
            if jenis == "sambel" and info["kategori"] == "sambel":
                return True
            if jenis == "karedok" and info["nama"] == "Karedok":
                return True
        return False

    rincian_bagian = []
    lulus = True
    for jenis, batas_bawah, batas_atas in PASANGAN_BAKAKAK:
        jumlah = sum(1 for order_id in dengan_bakakak if punya(order_id, jenis))
        rasio = jumlah / len(dengan_bakakak)
        masuk = batas_bawah - TOLERANSI_PORSI <= rasio <= batas_atas + TOLERANSI_PORSI
        lulus = lulus and masuk
        rincian_bagian.append(
            f"{jenis} {rasio:.2f} ({batas_bawah}-{batas_atas}) {'ok' if masuk else 'lewat'}"
        )
    return lulus, f"{len(dengan_bakakak)} pesanan Bakakak: " + "; ".join(rincian_bagian)


def aturan_7(bahan: Bahan) -> tuple[bool, str]:
    """Waktu saji 15-60 menit, diukur dari waktu pesan ke waktu disajikan."""
    bawah, atas = RENTANG_SAJI_MENIT
    pelanggaran = []
    untuk_diperiksa = 0
    for order in bahan.orders:
        pesan = baca_waktu(order.get("waktu_pesan"))
        saji = baca_waktu(order.get("waktu_disajikan")) or baca_waktu(order.get("waktu_siap"))
        if pesan is None or saji is None:
            continue
        untuk_diperiksa += 1
        menit = _menit(saji - pesan)
        if not (bawah <= menit <= atas):
            pelanggaran.append(f"{order['order_id'].strip()}={menit} menit")
    rincian = f"{len(pelanggaran)} pelanggaran dari {untuk_diperiksa} pesanan (batas {bawah}-{atas})"
    if pelanggaran:
        rincian += f": {_cuplikan(pelanggaran)}"
    return not pelanggaran, rincian


def aturan_8(bahan: Bahan) -> tuple[bool, str]:
    """Waktu masak 10-20 menit, diukur dari waktu dimasak ke waktu siap."""
    bawah, atas = RENTANG_MASAK_MENIT
    pelanggaran = []
    untuk_diperiksa = 0
    for order in bahan.orders:
        siap = baca_waktu(order.get("waktu_siap"))
        mulai = baca_waktu(order.get("waktu_dimasak")) or baca_waktu(order.get("waktu_masuk_dapur"))
        if siap is None or mulai is None:
            continue
        untuk_diperiksa += 1
        menit = _menit(siap - mulai)
        if not (bawah <= menit <= atas):
            pelanggaran.append(f"{order['order_id'].strip()}={menit} menit")
    rincian = f"{len(pelanggaran)} pelanggaran dari {untuk_diperiksa} pesanan (batas {bawah}-{atas})"
    if pelanggaran:
        rincian += f": {_cuplikan(pelanggaran)}"
    return not pelanggaran, rincian


def aturan_9(bahan: Bahan) -> tuple[bool, str]:
    """Porsi bakakak ceil(orang/3.5), nila ceil(orang/2.5), per pesanan."""
    pelanggaran = []
    untuk_diperiksa = 0
    for order_id, item in sorted(bahan.item_per_order.items()):
        kunjungan = bahan.visit_per_id.get(bahan.order_per_id.get(order_id, {}).get("visit_id", "").strip())
        if kunjungan is None:
            continue
        orang = kunjungan["jumlah_orang"]
        bakakak = 0
        nila = 0
        for baris in item:
            info = bahan.info_item(baris)
            if info is None:
                continue
            jumlah = _ke_int(baris.get("jumlah")) or 0
            if info["nama"].startswith(AWALAN_BAKAKAK):
                bakakak += jumlah
            elif info["nama"].startswith(AWALAN_NILA):
                nila += jumlah
        if bakakak:
            untuk_diperiksa += 1
            wajib = _porsi("bakakak", orang)
            if bakakak != wajib:
                pelanggaran.append(f"{order_id} bakakak {bakakak} bukan {wajib} ({orang} orang)")
        if nila:
            untuk_diperiksa += 1
            wajib = _porsi("nila", orang)
            if nila != wajib:
                pelanggaran.append(f"{order_id} nila {nila} bukan {wajib} ({orang} orang)")
    rincian = f"{len(pelanggaran)} pelanggaran dari {untuk_diperiksa} keluarga menu yang dipesan"
    if pelanggaran:
        rincian += f": {_cuplikan(pelanggaran)}"
    return not pelanggaran, rincian


def aturan_10(bahan: Bahan) -> tuple[bool, str]:
    """Harga item sama dengan menu.csv assistant."""
    pelanggaran = []
    untuk_diperiksa = 0
    for item in bahan.order_items:
        info = bahan.info_item(item)
        if info is None:
            continue
        nama_varian = (item.get("nama_varian") or "").strip()
        harga_wajib = info["harga"].get(nama_varian)
        harga_csv = _ke_int(item.get("harga_satuan"))
        untuk_diperiksa += 1
        if harga_wajib is None:
            pelanggaran.append(
                f"{item['order_id'].strip()}/{item.get('nama_menu', '').strip()}:"
                f" varian {nama_varian or '-'} tidak ada di menu.csv"
            )
        elif harga_csv != harga_wajib:
            pelanggaran.append(
                f"{item['order_id'].strip()}/{item.get('nama_menu', '').strip()}:"
                f" {harga_csv} bukan {harga_wajib}"
            )
    rincian = f"{len(pelanggaran)} selisih dari {untuk_diperiksa} baris item"
    if pelanggaran:
        rincian += f": {_cuplikan(pelanggaran)}"
    return not pelanggaran, rincian


def aturan_11(bahan: Bahan) -> tuple[bool, str]:
    """Rentang jumlah dan harga_satuan."""
    bawah_jumlah, atas_jumlah = RENTANG_JUMLAH
    bawah_harga, atas_harga = RENTANG_HARGA_SATUAN
    pelanggaran = []
    for item in bahan.order_items:
        jumlah = _ke_int(item.get("jumlah"))
        harga = _ke_int(item.get("harga_satuan"))
        nama = item["order_id"].strip()
        if jumlah is None or not (bawah_jumlah <= jumlah <= atas_jumlah):
            pelanggaran.append(f"{nama} jumlah={item.get('jumlah')}")
        if harga is None or not (bawah_harga <= harga <= atas_harga):
            pelanggaran.append(f"{nama} harga_satuan={item.get('harga_satuan')}")
    rincian = (
        f"{len(pelanggaran)} pelanggaran dari {len(bahan.order_items)} baris item"
        f" (jumlah {bawah_jumlah}-{atas_jumlah}, harga {bawah_harga}-{atas_harga})"
    )
    if pelanggaran:
        rincian += f": {_cuplikan(pelanggaran)}"
    return not pelanggaran, rincian


def aturan_12(bahan: Bahan) -> tuple[bool, str]:
    """Tidak ada grup hanya minuman di pesanan pertama.

    Lebih longgar daripada aturan 3: pesanan pertama boleh tanpa makanan selama
    masih memuat item non-minuman (mis. sambel atau gorengan).
    """
    pelanggaran = []
    pertama = bahan.pesanan_pertama()
    for visit_id, order_id in sorted(pertama.items()):
        item = bahan.item_per_order.get(order_id, [])
        kategori = set()
        for baris in item:
            info = bahan.info_item(baris)
            if info is not None:
                kategori.add(info["kategori"])
        if kategori == {"minuman"}:
            pelanggaran.append(f"{visit_id}/{order_id}")
    rincian = f"{len(pelanggaran)} pelanggaran dari {len(pertama)} pesanan pertama"
    if pelanggaran:
        rincian += f": {_cuplikan(pelanggaran)}"
    return not pelanggaran, rincian


def aturan_13(bahan: Bahan) -> tuple[bool, str]:
    """Tanggal merah di rentang data tertandai, termasuk di ringkasan bila ada."""
    libur = baca_libur_nasional(bahan.path_libur)
    tanggal = bahan.tanggal_kunjungan()
    if not tanggal:
        return False, "tidak ada tanggal kunjungan maupun tanggal pesanan"

    awal, akhir = min(tanggal), max(tanggal)
    libur_rentang = sorted(
        t for t in {baca_tanggal(teks) for teks in libur} if t is not None and awal <= t <= akhir
    )
    hilang = [t.isoformat() for t in libur_rentang if t not in tanggal]

    catatan = [f"{len(libur_rentang)} tanggal merah di rentang {awal} sampai {akhir}"]
    if libur_rentang:
        catatan.append("tertandai: " + ", ".join(t.isoformat() for t in libur_rentang if t in tanggal))
    lulus = not hilang
    if hilang:
        catatan.append("tidak tertandai: " + ", ".join(hilang))

    if bahan.path_ringkasan.exists():
        try:
            isi = json.loads(bahan.path_ringkasan.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            lulus = False
            catatan.append(f"{NAMA_BERKAS_RINGKASAN} tidak bisa dibaca")
        else:
            tertulis = sorted((isi.get("tanggal_merah") or []))
            wajib = [t.isoformat() for t in libur_rentang]
            if tertulis == wajib:
                catatan.append("ringkasan_pesanan.json cocok")
            else:
                lulus = False
                catatan.append(
                    f"ringkasan_pesanan.json menulis {tertulis} bukan {wajib}"
                )
    return lulus, "; ".join(catatan)


def aturan_14(bahan: Bahan) -> tuple[bool, str]:
    """Setiap kode_menu ada di menu.csv dan berbentuk kode yang sah."""
    pelanggaran = []
    for item in bahan.order_items:
        kode = (item.get("kode_menu") or "").strip()
        nama = (item.get("nama_menu") or "").strip()
        if not POLA_KODE_MENU.match(kode):
            pelanggaran.append(f"{item['order_id'].strip()}/{nama}: kode {kode or 'kosong'} tidak berpola")
        elif kode not in bahan.menu:
            pelanggaran.append(f"{item['order_id'].strip()}/{nama}: kode {kode} tidak ada di menu.csv")
        elif bahan.menu[kode]["nama"] != nama:
            pelanggaran.append(
                f"{item['order_id'].strip()}: kode {kode} milik {bahan.menu[kode]['nama']}, bukan {nama}"
            )
    rincian = (
        f"{len(pelanggaran)} gagal dari {len(bahan.order_items)} baris item"
        f" (menu.csv punya {len(bahan.menu)} menu)"
    )
    if pelanggaran:
        rincian += f": {_cuplikan(pelanggaran)}"
    return not pelanggaran, rincian


def aturan_15(bahan: Bahan) -> tuple[bool, str]:
    """order_items bisa dikelompokkan per order_id untuk aturan asosiasi."""
    tanpa_item = [
        order_id for order_id in bahan.order_per_id if not bahan.item_per_order.get(order_id)
    ]
    asing = [
        order_id for order_id in bahan.item_per_order if order_id not in bahan.order_per_id
    ]
    rincian = (
        f"{len(tanpa_item)} pesanan tanpa item dari {len(bahan.order_per_id)} pesanan,"
        f" {len(asing)} order_id item tidak dikenal"
    )
    if tanpa_item:
        rincian += f": {_cuplikan(sorted(tanpa_item))}"
    if asing:
        rincian += f"; asing: {_cuplikan(sorted(asing))}"
    return not tanpa_item and not asing, rincian


PEMERIKSA = {
    1: aturan_1,
    2: aturan_2,
    3: aturan_3,
    4: aturan_4,
    5: aturan_5,
    6: aturan_6,
    7: aturan_7,
    8: aturan_8,
    9: aturan_9,
    10: aturan_10,
    11: aturan_11,
    12: aturan_12,
    13: aturan_13,
    14: aturan_14,
    15: aturan_15,
}


# ---------------------------------------------------------------------------
# Menjalankan semua aturan
# ---------------------------------------------------------------------------
def validasi(
    folder: Path,
    kunjungan: Path | None = None,
    menu: Path | None = None,
    libur: Path | None = None,
) -> list[Hasil]:
    """Jalankan 15 aturan pada satu folder data pesanan, kembalikan hasilnya."""
    bahan = Bahan(folder, kunjungan, menu, libur)
    hasil: list[Hasil] = []
    for nomor, judul, _batas in ATURAN:
        lulus, rincian = PEMERIKSA[nomor](bahan)
        hasil.append(Hasil(nomor=nomor, judul=judul, lulus=lulus, rincian=rincian))
    return hasil


def format_baris(hasil: Hasil) -> str:
    """Satu baris keluaran: nomor, LULUS atau GAGAL, judul, rincian."""
    status = "LULUS" if hasil.lulus else "GAGAL"
    return f"{hasil.nomor:02d} {status:<5} {hasil.judul}  ({hasil.rincian})"


def ringkasan(hasil: list[Hasil]) -> tuple[int, int]:
    """Jumlah aturan lulus dan gagal."""
    lulus = sum(1 for h in hasil if h.lulus)
    return lulus, len(hasil) - lulus


def main(argv: list[str] | None = None) -> int:
    """Titik masuk CLI. Kode keluar 1 bila ada aturan yang gagal."""
    parser = argparse.ArgumentParser(
        description="Validasi 15 aturan data pesanan sintetis."
    )
    parser.add_argument("--folder", type=Path, default=FOLDER_BAKU,
                        help=f"folder berisi orders.csv, order_items.csv, bills.csv, payments.csv (bawaan {FOLDER_BAKU})")
    parser.add_argument("--kunjungan", type=Path, default=None,
                        help="visits.csv (bawaan: di folder, lalu ml/data/sintetis/visits.csv)")
    parser.add_argument("--menu", type=Path, default=None,
                        help="menu.csv assistant (bawaan: di folder, lalu ml/assistant/data/menu.csv)")
    parser.add_argument("--libur", type=Path, default=None,
                        help="libur-nasional.js (bawaan: di folder, lalu api/src/config/libur-nasional.js)")
    argumen = parser.parse_args(argv)

    try:
        hasil = validasi(argumen.folder, argumen.kunjungan, argumen.menu, argumen.libur)
    except (FileNotFoundError, ValueError, RuntimeError) as kesalahan:
        print(f"validasi tidak bisa dijalankan: {kesalahan}", file=sys.stderr)
        return 2

    for satu in hasil:
        print(format_baris(satu))
    lulus, gagal = ringkasan(hasil)
    print(f"{lulus} lulus, {gagal} gagal")
    return 1 if gagal else 0


if __name__ == "__main__":
    raise SystemExit(main())
