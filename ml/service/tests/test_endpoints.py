"""Rencana Pengujian Project Plan, baris "Layanan AI (FastAPI)":
setiap endpoint diuji dengan input valid (200), tidak valid (422), dan tanpa / salah API key (401)."""

import pytest

from .conftest import KUNCI

CONTOH = {
    "/ai/wait-time": {
        "waktu": "2026-11-22T05:10:00.000Z", "jumlah_orang": 5, "grup_di_depan": 3, "orang_di_depan": 11,
        "meja": {"total": 27, "kosong": 0, "kosong_per_kapasitas": {"4": 0, "6": 0}},
        "rata_rata_lama_duduk_menit": 62,
    },
    "/ai/recommend": {
        "jumlah_orang": 4, "keranjang": [{"menu_item_id": 1, "menu_variant_id": 2, "jumlah": 1}],
        "preferensi": ["sayur"], "budget_per_orang": 50000, "waktu": "2026-11-22T05:40:00.000Z",
        "menu_tersedia": [
            {"menu_item_id": 1, "nama": "Bakakak Ayam Kampung", "kategori": "makanan", "tag": ["ayam"],
             "varian": [{"id": 2, "nama": "Sedang", "harga": 120000}]},
            {"menu_item_id": 24, "nama": "Karedok", "kategori": "makanan", "tag": ["sayur"],
             "varian": [{"id": 30, "nama": "Reguler", "harga": 20000}]},
        ],
    },
    "/ai/survey/analyze": {"survey_id": 15, "rating": 4, "rating_rasa": 5, "rating_waktu_tunggu": 2,
                           "rating_pelayanan": 4, "komentar": "Enak, tapi nunggunya lama"},
    "/ai/crowd-forecast": {"tanggal": "2026-11-24", "riwayat": [
        {"tanggal": "2026-11-17", "jam": "12:00", "grup_datang": 14, "orang_datang": 52}]},
    "/ai/simulate": {"tanggal": "2026-11-24", "skenario": {"tambah_meja": 3, "kenaikan_pengunjung_persen": 20},
                     "kondisi_sekarang": {"jumlah_meja": 27, "kapasitas_total": 120,
                                          "rata_rata_lama_duduk_menit": 62, "rata_rata_orang_per_grup": 3.7}},
    "/ai/intent": {"text": "Masih ada meja kosong buat 4 orang?"},
    "/ai/menu-review/analyze": {"review_id": 31, "nama_menu": "Bakakak Ayam Kampung", "rating": 5,
                                "ulasan": "Ayamnya empuk, bumbunya meresap"},
    "/ai/assistant/chat": {"pesan": "Berapa harga bakakak?"},
    "/ai/survey/summary": {"dari": "2026-11-16", "sampai": "2026-11-22", "survei": [
        {"rating": 4, "rating_rasa": 5, "rating_waktu_tunggu": 2, "rating_pelayanan": 4,
         "komentar": "Enak, tapi nunggunya lama", "sentimen": "campuran", "kategori": ["rasa_makanan", "waktu_tunggu"],
         "waktu": "2026-11-22T06:45:00.000Z"}]},
}

# Input yang salah untuk tiap endpoint -> harus 422
SALAH = {
    "/ai/wait-time": {**CONTOH["/ai/wait-time"], "jumlah_orang": "lima"},
    "/ai/recommend": {**CONTOH["/ai/recommend"], "jumlah_orang": 0},
    "/ai/survey/analyze": {**CONTOH["/ai/survey/analyze"], "komentar": ""},
    "/ai/crowd-forecast": {"tanggal": "2026-11-24", "riwayat": [
        {"tanggal": "2026-11-17", "jam": "25:00", "grup_datang": 14, "orang_datang": 52}]},
    "/ai/simulate": {**CONTOH["/ai/simulate"], "skenario": {"tambah_meja": -40}},
    "/ai/intent": {"text": ""},
    "/ai/menu-review/analyze": {**CONTOH["/ai/menu-review/analyze"], "ulasan": ""},
    "/ai/assistant/chat": {"pesan": "x" * 501},
    "/ai/survey/summary": {"dari": "bukan-tanggal", "sampai": "2026-11-22", "survei": []},
}

ENDPOINTS = list(CONTOH)


def test_health_tanpa_kunci(client):
    r = client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    for nama in ("wait_time", "recommend", "assistant", "survey", "crowd_forecast", "simulate"):
        assert nama in body["model"]


@pytest.mark.parametrize("path", ENDPOINTS)
def test_input_valid_200_dan_ada_model_versi(client, path):
    r = client.post(path, json=CONTOH[path], headers=KUNCI)
    assert r.status_code == 200, r.text
    assert "model_versi" in r.json()
    assert "X-Latency-Ms" in r.headers  # latensi dicatat


@pytest.mark.parametrize("path", ENDPOINTS)
def test_input_salah_422(client, path):
    r = client.post(path, json=SALAH[path], headers=KUNCI)
    assert r.status_code == 422, r.text


@pytest.mark.parametrize("path", ENDPOINTS)
def test_tanpa_kunci_401(client, path):
    assert client.post(path, json=CONTOH[path]).status_code == 401


@pytest.mark.parametrize("path", ENDPOINTS)
def test_kunci_salah_401(client, path):
    assert client.post(path, json=CONTOH[path], headers={"X-API-Key": "salah"}).status_code == 401
