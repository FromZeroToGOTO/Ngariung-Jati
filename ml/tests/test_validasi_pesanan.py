"""Tes validator 15 aturan data pesanan sintetis.

Cara kerja: fixture di ``ml/tests/fixtures/validasi/`` sengaja dirusak satu
aturan pada satu waktu, lalu dibuktikan bahwa validator menangkap pelanggaran
itu. Fixture ``bersih`` harus lulus 15/15.
"""
from __future__ import annotations

import csv
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parent
sys.path.insert(0, str(ROOT / "scripts"))

import validasi_pesanan as vp  # noqa: E402

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "validasi"
BERSIH = FIXTURE / "bersih"
SKRIP = ROOT / "scripts" / "validasi_pesanan.py"

# Fixture pelanggaran: nama folder -> aturan yang WAJIB gagal, dan aturan yang
# wajib tetap lulus supaya pelanggarannya benar-benar terisolasi.
PELANGGARAN = {
    "kunjungan_tanpa_pesanan": ([1], []),
    "disajikan_setelah_pulang": ([2], []),
    "minuman_pertama": ([3, 12], []),
    "lima_pic_meleset": ([4], []),
    "bakakak_bukan_juara": ([5], []),
    "pasangan_bakakak": ([6], []),
    "saji_90_menit": ([7], []),
    "masak_5_menit": ([8], []),
    "porsi_bakakak_salah": ([9], []),
    "harga_tidak_cocok": ([10], []),
    "jumlah_nol": ([11], []),
    "tanggal_merah_hilang": ([13], []),
    "kode_menu_asing": ([14], []),
    "pesanan_tanpa_item": ([15], []),
}


def gagal_dari(folder: Path) -> list[int]:
    """Nomor aturan yang GAGAL pada satu folder fixture."""
    return [h.nomor for h in vp.validasi(folder) if not h.lulus]


# ---------------------------------------------------------------------------
# Fixture bersih
# ---------------------------------------------------------------------------
def test_fixture_bersih_lulus_15_dari_15():
    hasil = vp.validasi(BERSIH)
    assert len(hasil) == 15
    assert [h.nomor for h in hasil] == list(range(1, 16))
    gagal = [f"{h.nomor}: {h.rincian}" for h in hasil if not h.lulus]
    assert gagal == [], f"fixture bersih seharusnya lulus semua, gagal: {gagal}"


def test_ringkasan_bersih_lima_belas_lulus():
    assert vp.ringkasan(vp.validasi(BERSIH)) == (15, 0)


def test_tidak_ada_aturan_16():
    """Aturan 16 sengaja tidak ada: PIC Q38 mengizinkan tamu makan lewat jam tutup."""
    assert [nomor for nomor, _, _ in vp.ATURAN] == list(range(1, 16))
    assert 16 not in vp.PEMERIKSA


# ---------------------------------------------------------------------------
# Bukti tiap aturan bisa menangkap pelanggaran
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("nama", sorted(PELANGGARAN))
def test_fixture_pelanggaran_tertangkap(nama):
    wajib_gagal, wajib_lulus = PELANGGARAN[nama]
    gagal = gagal_dari(FIXTURE / nama)
    for nomor in wajib_gagal:
        assert nomor in gagal, f"{nama} seharusnya melanggar aturan {nomor}, gagal={gagal}"
    for nomor in wajib_lulus:
        assert nomor not in gagal, f"{nama} tidak boleh melanggar aturan {nomor}, gagal={gagal}"
    assert vp.ringkasan(vp.validasi(FIXTURE / nama))[1] > 0


def test_semua_fixture_ada():
    hilang = [nama for nama in PELANGGARAN if not (FIXTURE / nama).is_dir()]
    assert hilang == [], f"folder fixture hilang: {hilang}"
    assert BERSIH.is_dir()


# ---------------------------------------------------------------------------
# Rincian tiap aturan yang wajib terbaca di keluaran
# ---------------------------------------------------------------------------
def test_aturan_1_menyebut_kunjungan_yang_tanpa_pesanan():
    hasil = {h.nomor: h for h in vp.validasi(FIXTURE / "kunjungan_tanpa_pesanan")}
    assert not hasil[1].lulus
    assert "1 pelanggaran" in hasil[1].rincian
    assert "V006" in hasil[1].rincian


def test_aturan_3_memisahkan_makanan_dari_minuman():
    """Pesanan pertama hanya minuman: aturan 3 gagal, aturan 12 ikut gagal."""
    hasil = {h.nomor: h for h in vp.validasi(FIXTURE / "minuman_pertama")}
    assert not hasil[3].lulus
    assert not hasil[12].lulus
    assert "V001" in hasil[3].rincian


def test_aturan_7_menyebut_menit_saji_sebenarnya():
    hasil = {h.nomor: h for h in vp.validasi(FIXTURE / "saji_90_menit")}
    assert not hasil[7].lulus
    assert "90.0 menit" in hasil[7].rincian
    assert "O001" in hasil[7].rincian


def test_aturan_8_mengukur_masak_dari_masuk_dapur():
    hasil = {h.nomor: h for h in vp.validasi(FIXTURE / "masak_5_menit")}
    assert not hasil[8].lulus
    assert "O001" in hasil[8].rincian


def test_aturan_9_menyebut_porsi_wajib():
    hasil = {h.nomor: h for h in vp.validasi(FIXTURE / "porsi_bakakak_salah")}
    assert not hasil[9].lulus
    assert "bukan 2" in hasil[9].rincian


def test_aturan_4_menyebut_peringkat_sebenarnya():
    hasil = {h.nomor: h for h in vp.validasi(FIXTURE / "lima_pic_meleset")}
    assert not hasil[4].lulus
    assert "Karedok" in hasil[4].rincian


def test_aturan_5_membandingkan_dua_teratas():
    hasil = {h.nomor: h for h in vp.validasi(FIXTURE / "bakakak_bukan_juara")}
    assert not hasil[5].lulus
    assert "Nila Bakar" in hasil[5].rincian


def test_aturan_6_mengukur_rasio_pasangan():
    hasil = {h.nomor: h for h in vp.validasi(FIXTURE / "pasangan_bakakak")}
    assert not hasil[6].lulus
    assert "nasi" in hasil[6].rincian


def test_aturan_13_mendeteksi_tanggal_merah_janggal():
    hasil = {h.nomor: h for h in vp.validasi(FIXTURE / "tanggal_merah_hilang")}
    assert not hasil[13].lulus
    assert "2026-08-17" in hasil[13].rincian


def test_aturan_14_menyebut_kode_yang_tidak_ada():
    hasil = {h.nomor: h for h in vp.validasi(FIXTURE / "kode_menu_asing")}
    assert not hasil[14].lulus
    assert "M99" in hasil[14].rincian


def test_aturan_15_menghitung_pesanan_tanpa_item():
    hasil = {h.nomor: h for h in vp.validasi(FIXTURE / "pesanan_tanpa_item")}
    assert not hasil[15].lulus
    assert "O007" in hasil[15].rincian


# ---------------------------------------------------------------------------
# Pembacaan berkas
# ---------------------------------------------------------------------------
def test_baca_csv_menolak_kolom_kontrak_yang_hilang(tmp_path):
    berkas = tmp_path / "orders.csv"
    berkas.write_text("order_id,visit_id\nO1,V1\n", encoding="utf-8")
    with pytest.raises(ValueError, match="kolom"):
        vp.baca_csv(berkas, "orders")


def test_baca_csv_melempar_pesan_jelas_bila_berkas_tidak_ada(tmp_path):
    with pytest.raises(FileNotFoundError, match="order_items"):
        vp.baca_csv(tmp_path / "order_items.csv", "order_items")


def test_baca_menu_53_baris_dan_harga_varian():
    menu = vp.baca_menu(vp.MENU_BAKU)
    assert len(menu) == 53
    assert menu["M03"]["nama"] == "Bakakak Ayam Kampung"
    assert menu["M03"]["harga"] == {"Sedang": 120000, "Besar": 125000}
    assert menu["M01"]["harga"] == {"Reguler": 7000}


def test_baca_kunjungan_menandai_yang_duduk():
    kunjungan = vp.baca_kunjungan(BERSIH / "visits.csv")
    assert set(kunjungan) == {"V001", "V002", "V003", "V004", "V005", "V006", "V007"}
    duduk = {k for k, v in kunjungan.items() if v["duduk"]}
    assert duduk == {"V001", "V002", "V003", "V004", "V005", "V006"}
    assert kunjungan["V002"]["jumlah_orang"] == 6


def test_baca_waktu_menganggap_waktu_tanpa_offset_sebagai_wib():
    waktu = vp.baca_waktu("2026-08-01T11:05:00")
    assert waktu is not None
    assert waktu.utcoffset().total_seconds() == 7 * 3600
    assert waktu.hour == 11


def test_baca_waktu_kosong_dan_rusak_jadi_none():
    assert vp.baca_waktu("") is None
    assert vp.baca_waktu(None) is None
    assert vp.baca_waktu("bukan waktu") is None


def test_porsi_mengikuti_pic_nomor_32():
    assert vp._porsi("bakakak", 1) == 1
    assert vp._porsi("bakakak", 4) == 2
    assert vp._porsi("bakakak", 6) == 2
    assert vp._porsi("bakakak", 7) == 2
    assert vp._porsi("bakakak", 8) == 3
    assert vp._porsi("nila", 2) == 1
    assert vp._porsi("nila", 3) == 2
    assert vp._porsi("nila", 6) == 3


def test_frekuensi_dihitung_dari_jumlah_baris_bukan_porsi():
    """Bakakak 1 ekor per pesanan: tiga baris bernilai 3, bukan 8 porsi."""
    bahan = vp.Bahan(BERSIH, None, None, None)
    frekuensi = dict(bahan.frekuensi_laris())
    assert frekuensi["Bakakak Ayam Kampung"] == 6
    assert frekuensi["Nila Bakar"] == 5


def test_frekuensi_tanpa_nasi():
    bahan = vp.Bahan(BERSIH, None, None, None)
    nama = [n for n, _ in bahan.frekuensi_laris()]
    assert "Nasi" not in nama
    assert "Nasi Tutug Oncom" not in nama


def test_frekuensi_hanya_kategori_makanan():
    bahan = vp.Bahan(BERSIH, None, None, None)
    nama = {n for n, _ in bahan.frekuensi_laris()}
    assert "Es Teh Manis" not in nama
    assert "Sambel Terasi" not in nama


# ---------------------------------------------------------------------------
# Sumber menu dan libur nasional
# ---------------------------------------------------------------------------
def test_libur_nasional_dibaca_dari_berkas_repo():
    """Daftar libur tidak disalin: dibaca dari kalender bersama shared/data/libur-nasional.json."""
    libur = vp.baca_libur_nasional(vp.LIBUR_BAKU)
    assert libur.get("2026-08-17") == "Hari Kemerdekaan Republik Indonesia"
    assert libur.get("2026-08-25") == "Maulid Nabi Muhammad SAW"


def test_fixture_tidak_menyalin_daftar_libur():
    """Fixture wajib memakai kalender libur repo, bukan salinannya sendiri."""
    salinan = sorted(p for p in FIXTURE.rglob("libur*"))
    assert salinan == [], f"fixture tidak boleh menyalin daftar libur: {salinan}"


def test_libur_nasional_berkas_hilang_melempar_pesan_jelas(tmp_path):
    with pytest.raises(RuntimeError, match="libur"):
        vp.baca_libur_nasional(tmp_path / "tidak-ada.json")


def test_aturan_13_memakai_ringkasan_bila_ada(tmp_path):
    """Bila ringkasan_pesanan.json ada, isi tanggal_merah ikut diperiksa."""
    folder = tmp_path / "salinan"
    shutil.copytree(BERSIH, folder)
    ringkasan = {
        "tanggal_merah": ["2026-08-17"],
        "lima_teratas": [["Bakakak Ayam Kampung", 6]],
    }
    (folder / vp.NAMA_BERKAS_RINGKASAN).write_text(json.dumps(ringkasan), encoding="utf-8")
    hasil = {h.nomor: h for h in vp.validasi(folder)}
    assert not hasil[13].lulus
    assert "2026-08-25" in hasil[13].rincian


def test_aturan_13_lulus_bila_ringkasan_cocok(tmp_path):
    folder = tmp_path / "salinan"
    shutil.copytree(BERSIH, folder)
    ringkasan = {"tanggal_merah": ["2026-08-17", "2026-08-25"]}
    (folder / vp.NAMA_BERKAS_RINGKASAN).write_text(json.dumps(ringkasan), encoding="utf-8")
    hasil = {h.nomor: h for h in vp.validasi(folder)}
    assert hasil[13].lulus


# ---------------------------------------------------------------------------
# Keluaran CLI
# ---------------------------------------------------------------------------
def jalankan_cli(folder: Path) -> subprocess.CompletedProcess:
    """Jalankan validator sebagai skrip, tanpa shell."""
    return subprocess.run(
        [sys.executable, str(SKRIP), "--folder", str(folder)],
        capture_output=True,
        text=True,
        cwd=str(REPO),
        check=False,
    )


def test_cli_mengeluarkan_15_baris_then_ringkasan():
    hasil = jalankan_cli(BERSIH)
    assert hasil.returncode == 0, hasil.stderr
    baris = hasil.stdout.strip().splitlines()
    assert len(baris) == 16, baris
    for nomor, satu in enumerate(baris[:15], start=1):
        assert satu.split()[0] == f"{nomor:02d}"
        assert "LULUS" in satu
    assert baris[15] == "15 lulus, 0 gagal"


def test_cli_memberi_kode_keluar_1_saat_ada_yang_gagal():
    hasil = jalankan_cli(FIXTURE / "saji_90_menit")
    assert hasil.returncode == 1
    assert "14 lulus, 1 gagal" in hasil.stdout


def test_cli_folder_baku_dari_papan_setelan():
    assert vp.FOLDER_BAKU == ROOT / "data" / "sintetis" / "pesanan"


# ---------------------------------------------------------------------------
# Validator berdiri sendiri
# ---------------------------------------------------------------------------
def test_validator_tidak_mengimpor_generator():
    """Validator harus berdiri sendiri: tidak ada impor generate_pesanan."""
    import ast

    pohon = ast.parse(SKRIP.read_text(encoding="utf-8"))
    modul = set()
    for simpul in ast.walk(pohon):
        if isinstance(simpul, ast.Import):
            modul.update(alias.name.split(".")[0] for alias in simpul.names)
        elif isinstance(simpul, ast.ImportFrom) and simpul.module:
            modul.add(simpul.module.split(".")[0])
    assert "generate_pesanan" not in modul
    # hanya pustaka bawaan
    assert modul <= {
        "__future__", "argparse", "csv", "json", "math", "re", "subprocess",
        "sys", "dataclasses", "datetime", "pathlib",
    }, modul


def test_semua_empat_csv_kontrak_dibaca():
    """Kontrak empat CSV. Validator gagal jelas bila salah satunya hilang."""
    for kunci, nama in (
        ("orders", "orders.csv"),
        ("order_items", "order_items.csv"),
        ("bills", "bills.csv"),
        ("payments", "payments.csv"),
    ):
        kolom = vp.KOLOM[kunci]
        with (BERSIH / nama).open(newline="", encoding="utf-8") as berkas:
            assert csv.DictReader(berkas).fieldnames == kolom, nama
