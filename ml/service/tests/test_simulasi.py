"""Tes mesin simulasi antrean: sifat yang harus selalu benar.

Tidak butuh FastAPI dan tidak butuh database. Beberapa tes membaca berkas hasil
(`kalibrasi_simulasi.json`, `hasil_akurasi.json`) karena angka di dokumen harus berasal
dari berkas itu, bukan dari ingatan penulisnya.
"""
import json
import statistics
import unittest
from datetime import date
from pathlib import Path

from app.simulasi import simulasi_api

AKAR = Path(__file__).resolve().parents[3]
KAL = AKAR / "ml" / "service" / "data" / "simulasi" / "kalibrasi_simulasi.json"
AKURASI = AKAR / "docs" / "simulasi" / "hasil_akurasi.json"


class Kalibrasi(unittest.TestCase):
    def setUp(self):
        self.kal = simulasi_api.muat_kalibrasi(KAL)

    def test_kunci_wajib_ada(self):
        for kunci in ("versi", "jeda_bersih_meja_menit", "ulangan", "meja", "jenis_hari"):
            self.assertIn(kunci, self.kal)
        for jenis in ("hari_biasa", "akhir_pekan"):
            p = self.kal["jenis_hari"][jenis]
            self.assertGreater(p["grup_per_hari"], 0)
            # Tiap jam dibulatkan 6 desimal saat ditulis, jadi jumlah 9 kunci bisa melenceng
            # sampai 9 x 0,5e-6. Yang diuji: totalnya 1 dalam batas pembulatan itu.
            self.assertAlmostEqual(sum(p["profil_jam"].values()), 1.0, delta=1e-5)
            self.assertEqual(len(p["lama_duduk_kuantil"]), 19)

    def test_sumber_kalibrasi_ada_di_repo(self):
        sumber = self.kal["sumber"]
        self.assertTrue(sumber.startswith("ml/data/sintetis/visits.csv"), sumber)
        self.assertTrue((AKAR / "ml" / "data" / "sintetis" / "visits.csv").is_file())

    def test_jumlah_hari_kalibrasi_masuk_akal(self):
        total = sum(v["hari_teramati"] for v in self.kal["jenis_hari"].values())
        self.assertEqual(total, self.kal["dibangkitkan_dari_hari"])

    def test_kalibrasi_hilang_beri_pesan_jelas(self):
        with self.assertRaises(FileNotFoundError):
            simulasi_api.muat_kalibrasi(AKAR / "tidak" / "ada.json")


class Waktu(unittest.TestCase):
    def setUp(self):
        self.kal = simulasi_api.muat_kalibrasi(KAL)

    def test_sabtu_minggu_akhir_pekan(self):
        self.assertEqual(simulasi_api.jenis_hari("2026-11-28", self.kal), "akhir_pekan")
        self.assertEqual(simulasi_api.jenis_hari("2026-11-29", self.kal), "akhir_pekan")

    def test_hari_kerja_biasa(self):
        self.assertEqual(simulasi_api.jenis_hari("2026-11-24", self.kal), "hari_biasa")

    def test_tanggal_libur_memakai_profil_akhir_pekan(self):
        """Libur nasional dihitung sebagai akhir pekan, karena itu target pemakaian fitur.

        Dasarnya keputusan operasional: fitur "bagaimana jika" dipakai untuk hari libur juga,
        dan pola kunjungannya lebih dekat ke akhir pekan. Dataset sintetis tidak bisa
        menguatkan ini karena generatornya menulis holiday_uplift "unknown".

        Daftar tanggal merah disuntikkan supaya tes tidak lulus hanya karena kalibrasi kosong.
        Kalibrasi sungguhan memuatnya dari shared/data/libur-nasional.json.
        """
        kal = dict(self.kal, tanggal_merah=["2026-08-17", "2026-08-25"])
        self.assertEqual(simulasi_api.jenis_hari("2026-08-17", kal), "akhir_pekan")
        self.assertEqual(simulasi_api.jenis_hari("2026-08-25", kal), "akhir_pekan")
        # Senin biasa tetap hari kerja walau sebulan setelahnya ada libur
        self.assertEqual(simulasi_api.jenis_hari("2026-09-21", kal), "hari_biasa")
        # Sabtu tetap akhir pekan walau tidak ada di daftar tanggal merah
        self.assertEqual(simulasi_api.jenis_hari("2026-11-28", kal), "akhir_pekan")

    def test_tanpa_daftar_libur_tetap_jalan(self):
        """Kalibrasi lama tanpa kunci tanggal_merah tidak boleh meledak."""
        kal = {k: v for k, v in self.kal.items() if k != "tanggal_merah"}
        self.assertEqual(simulasi_api.jenis_hari("2026-08-17", kal), "hari_biasa")
        self.assertEqual(simulasi_api.jenis_hari("2026-11-28", kal), "akhir_pekan")


class Mesin(unittest.TestCase):
    def setUp(self):
        self.kal = simulasi_api.muat_kalibrasi(KAL)
        self.meja = simulasi_api.susun_meja(27, 120, self.kal)

    def _jalan(self, tanggal="2026-11-28", tambah=0, naik=0.0, ulangan=None):
        from app.schemas import KondisiSekarang, SimulateRequest, Skenario

        body = SimulateRequest(
            tanggal=tanggal,
            skenario=Skenario(tambah_meja=tambah, kenaikan_pengunjung_persen=naik),
            kondisi_sekarang=KondisiSekarang(
                jumlah_meja=27, kapasitas_total=120,
                rata_rata_lama_duduk_menit=45, rata_rata_orang_per_grup=4.0))
        return simulasi_api.simulasi(body.model_dump(mode="json"))

    def test_permintaan_sama_menghasilkan_angka_sama(self):
        a, b = self._jalan(), self._jalan()
        self.assertEqual(a, b)

    def test_menambah_meja_tidak_boleh_menaikkan_tunggu(self):
        dasar = self._jalan()["sesudah"]["rata_rata_tunggu_menit"]
        for tambah in (3, 10, 20):
            self.assertLessEqual(
                self._jalan(tambah=tambah)["sesudah"]["rata_rata_tunggu_menit"], dasar,
                f"+{tambah} meja menaikkan tunggu")

    def test_menambah_pengunjung_tidak_boleh_menurunkan_tunggu(self):
        dasar = self._jalan()["sesudah"]["rata_rata_tunggu_menit"]
        for naik in (20.0, 100.0):
            self.assertGreaterEqual(
                self._jalan(naik=naik)["sesudah"]["rata_rata_tunggu_menit"], dasar,
                f"+{naik:.0f}% pengunjung menurunkan tunggu")

    def test_kapasitas_meja_membedakan_hasil(self):
        """Susunan meja yang seluruhnya 4 kursi tidak bisa menampung 34,1% grup.

        Ini bukan hiasan: kalau mesin mengabaikan kapasitas dan hanya menghitung jumlah meja,
        kedua susunan akan menghasilkan angka yang sama dan tes ini gagal.
        """
        kal = dict(self.kal, tanggal_merah=[])
        campuran = simulasi_api.jalankan_hari(kal, "2026-11-24", [4] * 21 + [6] * 6,
                                              45.0, 3.98, 0.0)["rata"]
        semua_kecil = simulasi_api.jalankan_hari(kal, "2026-11-24", [4] * 27,
                                                 45.0, 3.98, 0.0)["rata"]
        self.assertGreater(semua_kecil, campuran,
                           "meja 4 kursi seharusnya lebih buruk, bukan sama atau lebih baik")
        self.assertGreater(semua_kecil - campuran, 10,
                           "selisihnya harus besar; grup di atas 4 orang tidak pernah dapat meja")

    def test_keluaran_berupa_bilangan_bulat(self):
        hasil = self._jalan()
        for bagian in ("sebelum", "sesudah"):
            for nilai in hasil[bagian].values():
                self.assertIsInstance(nilai, int)

    def test_versi_model_dilaporkan(self):
        self.assertEqual(self._jalan()["model_versi"], simulasi_api.VERSI)


class Akurasi(unittest.TestCase):
    def test_mae_tidak_melebihi_simpangan_harian(self):
        """Ambangnya variasi data sendiri, bukan angka pilihan penulis.

        Model yang MAE-nya lebih besar daripada simpangan baku nilai harian di hari uji
        tidak lebih berguna daripada menebak rata-rata.
        """
        hasil = json.loads(AKURASI.read_text(encoding="utf-8"))
        for jenis, v in hasil["per_jenis_hari"].items():
            self.assertLessEqual(v["mae_menit"], v["simpangan_harian_menit"],
                                 f"{jenis}: MAE {v['mae_menit']} > simpangan "
                                 f"{v['simpangan_harian_menit']}")

    def test_hari_uji_sesuai_protokol(self):
        hasil = json.loads(AKURASI.read_text(encoding="utf-8"))
        self.assertAlmostEqual(hasil["hari_latih"] / (hasil["hari_latih"] + hasil["hari_uji"]),
                               0.8, places=2)
        total = sum(v["hari_uji"] for v in hasil["per_jenis_hari"].values())
        self.assertEqual(total, hasil["hari_uji"])


if __name__ == "__main__":
    unittest.main()
