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


INTENT_SAH = {"menu_harga", "ketersediaan_menu", "status_antrean_meja", "status_pesanan", "info_outlet", "booking",
              "cara_pesan_bayar", "keluhan", "sapaan", "di_luar_topik"}


def _intent(client, teks):
    r = client.post("/ai/intent", json={"text": teks}, headers=KUNCI)
    assert r.status_code == 200, r.text
    return r.json()


def test_intent_bentuk_jawaban(client):
    body = _intent(client, CONTOH["/ai/intent"]["text"])
    assert set(body) == {"intents", "ambigu", "model_versi"}
    assert 1 <= len(body["intents"]) <= 2
    for item in body["intents"]:
        assert item["intent"] in INTENT_SAH
        assert 0 <= item["confidence"] <= 1
    conf = [i["confidence"] for i in body["intents"]]
    assert conf == sorted(conf, reverse=True)  # urut dari keyakinan tertinggi


def test_intent_pertanyaan_ganda_dua_intent(client):
    body = _intent(client, "Bisa booking Sabtu? Terus bakakak berapa?")
    assert {i["intent"] for i in body["intents"]} == {"booking", "menu_harga"}


def test_intent_salam_dengan_pertanyaan_tidak_dihitung_sapaan(client):
    body = _intent(client, "Halo, bakakak berapa?")
    assert [i["intent"] for i in body["intents"]] == ["menu_harga"]


def test_intent_salam_saja(client):
    assert [i["intent"] for i in _intent(client, "Makasih ya")["intents"]] == ["sapaan"]


def test_intent_ambigu(client):
    assert _intent(client, "Masih?")["ambigu"] is True


def test_intent_di_luar_topik(client):
    body = _intent(client, "Siapa presiden Indonesia?")
    assert body["intents"][0]["intent"] == "di_luar_topik" and body["ambigu"] is False


def test_crowd_forecast_batas_mengapit_prediksi(client):
    body = client.post("/ai/crowd-forecast", json=CONTOH["/ai/crowd-forecast"], headers=KUNCI).json()
    for jam in body["per_jam"]:
        assert jam["batas_bawah"] <= jam["prediksi_grup"] <= jam["batas_atas"]
