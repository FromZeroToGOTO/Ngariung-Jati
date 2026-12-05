"""Tes rute `/ai/simulate` dan `/health` memakai mesin antrean.

Berkas ini terpisah dari `test_simulasi.py` karena hanya lulus setelah `routers/prediktif.py`
disambungkan ke `simulasi_api`. Kalau digabung, commit mesin akan gagal hijau sebelum rute
disambung, dan urutan commit tidak bisa diverifikasi per langkah.

`/health` diuji di sini karena satu perubahan menyentuh keduanya: rute memakai mesin, dan
`/health` harus melaporkan versi yang sama supaya monitoring tidak berbohong.
"""
import os
import unittest

from fastapi.testclient import TestClient

from app.main import app
from app.simulasi import simulasi_api

KUNCI = {"X-API-Key": os.environ.get("AI_SERVICE_API_KEY", "kunci-test")}
KONDISI = {"jumlah_meja": 27, "kapasitas_total": 120,
           "rata_rata_lama_duduk_menit": 45, "rata_rata_orang_per_grup": 3.98}


class RuteSimulasi(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def _post(self, tanggal="2026-11-24", tambah=0, naik=0.0, kondisi=None):
        return self.client.post("/ai/simulate", headers=KUNCI, json={
            "tanggal": tanggal,
            "skenario": {"tambah_meja": tambah, "kenaikan_pengunjung_persen": naik},
            "kondisi_sekarang": kondisi or KONDISI})

    def test_memakai_mesin_antrean(self):
        r = self._post()
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["model_versi"], simulasi_api.VERSI)

    def test_bukan_angka_contoh(self):
        """Angka 28 dan 14 adalah tanda rute masih memakai konstanta dummy."""
        hasil = self._post().json()
        self.assertNotEqual(hasil["sebelum"]["rata_rata_tunggu_menit"], 28)
        self.assertNotEqual(hasil["sebelum"]["antrean_terpanjang"], 14)

    def test_kondisi_kirim_backend_dipakai(self):
        """Model lama menjawab sama untuk meja 4 dan meja 6 karena hanya membaca jumlah meja."""
        kecil = self._post(tanggal="2026-11-28",
                           kondisi={**KONDISI, "jumlah_meja": 27, "kapasitas_total": 108}).json()
        besar = self._post(tanggal="2026-11-28",
                           kondisi={**KONDISI, "jumlah_meja": 20, "kapasitas_total": 120}).json()
        self.assertNotEqual(kecil["sebelum"]["rata_rata_tunggu_menit"],
                            besar["sebelum"]["rata_rata_tunggu_menit"])

    def test_permintaan_sama_menghasilkan_angka_sama(self):
        self.assertEqual(self._post().json(), self._post().json())

    def test_tetap_422_untuk_input_salah(self):
        r = self.client.post("/ai/simulate", headers=KUNCI, json={
            "tanggal": "2026-11-24", "skenario": {"tambah_meja": -40},
            "kondisi_sekarang": KONDISI})
        self.assertEqual(r.status_code, 422)

    def test_tetap_401_tanpa_kunci(self):
        r = self.client.post("/ai/simulate", json={
            "tanggal": "2026-11-24", "skenario": {"tambah_meja": 3},
            "kondisi_sekarang": KONDISI})
        self.assertEqual(r.status_code, 401)


class Health(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_health_melaporkan_versi_mesin(self):
        """Monitoring yang melaporkan 'dummy' padahal rute memakai mesin adalah laporan palsu."""
        r = self.client.get("/health")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["model"]["simulate"], simulasi_api.VERSI)

    def test_health_tetap_200(self):
        """Healthcheck container bergantung pada 200, termasuk saat konfigurasi bermasalah."""
        self.assertEqual(self.client.get("/health").status_code, 200)
