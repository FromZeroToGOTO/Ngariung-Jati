"""Tes pembangkit kalibrasi simulasi dari dataset sintetis repo.

Sumber: ml/data/sintetis/visits.csv. Yang diuji adalah sifat yang membuat kalibrasi bisa
dipercaya: jam berjumlah satu, hasil tidak berubah antar jalan, dan hanya kunjungan hadir
yang dihitung.
"""
import json
import sys
from pathlib import Path

import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from kalibrasi_simulasi import _tanggal_merah, bangun_kalibrasi  # noqa: E402


@pytest.fixture
def contoh_visits() -> pd.DataFrame:
    """Dua hari kerja dan dua hari akhir pekan, cukup untuk menghitung profil."""
    baris = []
    for tanggal, day_type, jumlah in (
        ("2026-08-03", "weekday", 4),
        ("2026-08-04", "weekday", 6),
        ("2026-08-08", "weekend", 8),
        ("2026-08-09", "weekend", 10),
    ):
        for i in range(jumlah):
            baris.append({
                "visit_id": f"V{tanggal}-{i}",
                "visit_date": tanggal,
                "arrival_time": f"2026-08-0{1 if day_type == 'weekend' else 3}T"
                                f"{12 + i % 4:02d}:00:00+07:00",
                "group_size": 1 + i % 6,
                "day_type": day_type,
                "attendance_status": "attended",
                "seating_duration_minutes": 30 + (i % 5) * 10,
            })
    return pd.DataFrame(baris)


def semua_hari(visits: pd.DataFrame) -> list[str]:
    return sorted(visits["visit_date"].unique())


def test_profil_jam_berjumlah_satu(contoh_visits):
    kal = bangun_kalibrasi(contoh_visits, semua_hari(contoh_visits), jeda=3.0, ulangan=7)
    for jenis in ("hari_biasa", "akhir_pekan"):
        p = kal["jenis_hari"][jenis]["profil_jam"]
        # Tiap jam dibulatkan 6 desimal, jadi jumlahnya bisa melenceng sampai n x 0,5e-6.
        assert abs(sum(p.values()) - 1.0) < len(p) * 1e-6


def test_dua_kali_jalan_hasil_identik(contoh_visits):
    a = bangun_kalibrasi(contoh_visits, semua_hari(contoh_visits), 3.0, 7)
    b = bangun_kalibrasi(contoh_visits, semua_hari(contoh_visits), 3.0, 7)
    assert a == b


def test_hanya_kunjungan_hadir_yang_dihitung(contoh_visits):
    # Tanpa penyaringan, hari kerja berisi 4 + 6 grup = 5,0 per hari.
    asli = bangun_kalibrasi(contoh_visits, semua_hari(contoh_visits), 3.0, 7)
    assert asli["jenis_hari"]["hari_biasa"]["grup_per_hari"] == pytest.approx(5.0)

    # Dua baris pertama berasal dari 2026-08-03, jadi hari itu tersisa 2 grup: (2 + 6) / 2 = 4,0.
    batal = contoh_visits.copy()
    batal.loc[batal.index[:2], "attendance_status"] = "no_show"
    kal = bangun_kalibrasi(batal, semua_hari(contoh_visits), 3.0, 7)
    assert kal["jenis_hari"]["hari_biasa"]["grup_per_hari"] == pytest.approx(4.0)
    total = sum(v["hari_teramati"] for v in kal["jenis_hari"].values())
    assert total == 4


def test_kunci_wajib_ada(contoh_visits):
    kal = bangun_kalibrasi(contoh_visits, semua_hari(contoh_visits), 3.0, 7)
    for kunci in ("versi", "sumber", "dibangkitkan_dari_hari", "jeda_bersih_meja_menit",
                  "ulangan", "tanggal_merah", "meja", "jenis_hari"):
        assert kunci in kal
    for jenis in ("hari_biasa", "akhir_pekan"):
        for kunci in ("grup_per_hari", "hari_teramati", "rata_lama", "rata_orang",
                      "profil_jam", "ukuran_grup", "lama_duduk_kuantil"):
            assert kunci in kal["jenis_hari"][jenis]


def test_tanggal_merah_default_kosong(contoh_visits):
    """Tanpa argumen, tidak ada tanggal yang dikeluarkan; pemanggil yang menentukan daftarnya."""
    kal = bangun_kalibrasi(contoh_visits, semua_hari(contoh_visits), 3.0, 7)
    assert kal["tanggal_merah"] == []


def test_hari_libur_dikeluarkan_dari_hitungan(contoh_visits):
    """Libur diprediksi sebagai akhir pekan, jadi tidak boleh membentuk profil hari kerja.

    Fixture punya 2 hari kerja (2026-08-03 berisi 4 grup, 2026-08-04 berisi 6 grup), jadi
    tanpa pengecualian hari kerja bernilai (4 + 6) / 2 = 5,0. Kalau 2026-08-03 ditandai
    libur, hari kerja tersisa 6,0 dengan satu hari teramati.
    """
    hari = semua_hari(contoh_visits)
    tanpa = bangun_kalibrasi(contoh_visits, hari, 3.0, 7, tanggal_merah=[])
    dengan = bangun_kalibrasi(contoh_visits, hari, 3.0, 7, tanggal_merah=["2026-08-03"])

    assert tanpa["jenis_hari"]["hari_biasa"]["grup_per_hari"] == pytest.approx(5.0)
    assert dengan["jenis_hari"]["hari_biasa"]["grup_per_hari"] == pytest.approx(6.0)
    assert dengan["jenis_hari"]["hari_biasa"]["hari_teramati"] == 1
    assert dengan["dibangkitkan_dari_hari"] == 3
    assert tanpa["dibangkitkan_dari_hari"] == 4
    # daftar tetap ditulis apa adanya, sebagai catatan keputusan
    assert dengan["tanggal_merah"] == ["2026-08-03"]


def test_kalender_libur_dibaca_dari_berkas_repo():
    """Daftar diambil dari kalender bersama, bukan ditulis ulang di skrip."""
    akar = Path(__file__).resolve().parents[2]
    berkas = akar / "shared" / "data" / "libur-nasional.json"
    assert berkas.is_file(), "kalender libur bersama harus ada di repo"

    daftar = _tanggal_merah(akar)
    isi = json.loads(berkas.read_text(encoding="utf-8"))
    assert len(daftar) == len(isi["dates"])
    assert daftar == sorted(daftar)
    assert "2026-08-17" in daftar
    # kalender memuat lebih dari satu tahun; skrip tidak boleh memotongnya sendiri
    assert any(t.startswith("2027") for t in daftar)


def test_kalender_hilang_tidak_meledak(tmp_path):
    """Repo tanpa kalender tetap bisa membangun kalibrasi, hanya tanpa penanganan libur."""
    assert _tanggal_merah(tmp_path) == []
