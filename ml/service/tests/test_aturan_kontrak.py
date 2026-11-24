"""Syarat isi jawaban yang ditulis di kontrak API (backend memeriksa ulang, tapi kita juga menjaganya)."""

from .conftest import KUNCI
from .test_endpoints import CONTOH


def test_wait_time_urutan_estimasi(client):
    body = client.post("/ai/wait-time", json=CONTOH["/ai/wait-time"], headers=KUNCI).json()
    assert 0 <= body["estimasi_min"] <= body["estimasi_menit"] <= body["estimasi_max"]


def test_recommend_hanya_dari_menu_tersedia_dan_bukan_isi_keranjang(client):
    req = CONTOH["/ai/recommend"]
    body = client.post("/ai/recommend", json=req, headers=KUNCI).json()
    tersedia = {m["menu_item_id"] for m in req["menu_tersedia"]}
    di_keranjang = {k["menu_item_id"] for k in req["keranjang"]}
    assert len(body["rekomendasi"]) <= 5
    for r in body["rekomendasi"]:
        assert r["menu_item_id"] in tersedia
        assert r["menu_item_id"] not in di_keranjang


def test_survey_analyze_label_sesuai_daftar(client):
    body = client.post("/ai/survey/analyze", json=CONTOH["/ai/survey/analyze"], headers=KUNCI).json()
    assert body["sentimen"] in {"positif", "netral", "negatif"}
    assert set(body["kategori"]) <= {"rasa", "waktu_tunggu", "pelayanan", "kebersihan", "lainnya"}
    assert 0 <= body["skor_sentimen"] <= 1


def test_intent_label_sesuai_daftar_roy(client):
    body = client.post("/ai/intent", json=CONTOH["/ai/intent"], headers=KUNCI).json()
    assert body["intent"] in {"menu_harga", "status_antrean_meja", "info_outlet", "cara_pesan_bayar",
                              "di_luar_topik"}
    assert 0 <= body["confidence"] <= 1


def test_crowd_forecast_batas_mengapit_prediksi(client):
    body = client.post("/ai/crowd-forecast", json=CONTOH["/ai/crowd-forecast"], headers=KUNCI).json()
    for jam in body["per_jam"]:
        assert jam["batas_bawah"] <= jam["prediksi_grup"] <= jam["batas_atas"]
