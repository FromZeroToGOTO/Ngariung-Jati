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


SENTIMEN_SAH = {"positif", "negatif", "campuran"}
KATEGORI_SAH = {"rasa_makanan", "waktu_tunggu", "pelayanan", "harga", "suasana_tempat", "fasilitas_kebersihan",
                "lokasi_akses", "lainnya"}


def _survei(client, komentar, rating=4):
    body = {"survey_id": 1, "rating": rating, "komentar": komentar}
    r = client.post("/ai/survey/analyze", json=body, headers=KUNCI)
    assert r.status_code == 200, r.text
    return r.json()


def test_survey_analyze_label_sesuai_daftar(client):
    body = client.post("/ai/survey/analyze", json=CONTOH["/ai/survey/analyze"], headers=KUNCI).json()
    assert body["sentimen"] in SENTIMEN_SAH
    assert body["kategori"] and set(body["kategori"]) <= KATEGORI_SAH
    assert 0 <= body["skor_sentimen"] <= 1


def test_survey_analyze_tidak_memakai_bintang(client):
    # Komentar sama, bintang berbeda -> hasil harus sama (sentimen dari teks, bukan bintang)
    komentar = "Bakakaknya enak, tapi nunggunya sejam"
    assert _survei(client, komentar, rating=1) == _survei(client, komentar, rating=5)


def test_survey_analyze_campuran(client):
    body = _survei(client, "Bakakaknya enak, tapi nunggunya sejam lebih")
    assert body["sentimen"] == "campuran"
    assert {"rasa_makanan", "waktu_tunggu"} <= set(body["kategori"])


def test_survey_analyze_rating_tidak_valid_tetap_ditolak(client):
    r = client.post("/ai/survey/analyze", json={**CONTOH["/ai/survey/analyze"], "rating": 9}, headers=KUNCI)
    assert r.status_code == 422


def test_survey_analyze_tanpa_komentar_ditolak(client):
    body = {k: v for k, v in CONTOH["/ai/survey/analyze"].items() if k != "komentar"}
    assert client.post("/ai/survey/analyze", json=body, headers=KUNCI).status_code == 422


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
