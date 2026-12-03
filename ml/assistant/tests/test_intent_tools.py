import json

import httpx
import pytest

from sumping_ai.assistant.intent import INTENTS, REMOTE_INTENTS, IntentRouter, RemoteIntentClient, RuleIntentRouter
from sumping_ai.assistant.tools import (ERROR_FIXTURE, TOOL_SPECS, LiveStatus, LiveStatusClient, LiveStatusUnavailable,
                                        Toolbox, allowed_clock_times, format_availability, format_live_status)


# --------------------------------------------------------------------------- router aturan
@pytest.fixture(scope="module")
def rules(catalog):
    return RuleIntentRouter(catalog)


@pytest.mark.parametrize("text, expected", [
    ("Berapa harga Nasi Tutug Oncom?", "menu_harga"),
    ("apa itu karedok?", "menu_harga"),
    ("rekomendasi menu dong", "menu_harga"),
    ("How much is the grilled fish?", "menu_harga"),
    ("Apakah ada space kosong?", "status_antrean_meja"),
    ("antrean sekarang berapa?", "status_antrean_meja"),
    ("cobek belut masih ada?", "status_antrean_meja"),
    ("menu apa yang habis?", "status_antrean_meja"),
    ("Is there a table available right now?", "status_antrean_meja"),
    ("alamatnya di mana?", "info_outlet"),
    ("ada mushola nggak?", "info_outlet"),
    ("Ada tempat parkir?", "info_outlet"),
    ("Instagramnya apa?", "info_outlet"),
    ("gimana cara daftar waiting list?", "info_outlet"),
    ("bisa booking hari sabtu?", "info_outlet"),
    ("bisa bayar pakai QRIS?", "cara_pesan_bayar"),
    ("Bagaimana cara memesan makanan?", "cara_pesan_bayar"),
    ("how do I order?", "cara_pesan_bayar"),
    ("Lupa PIN meja, gimana?", "cara_pesan_bayar"),  # PIN kunjungan untuk QR meja (sejak 30 Nov)
    ("pintu masuknya di mana?", "info_outlet"),  # "pintu" bukan "pin"
    # Fitur pelanggan 30 Nov–1 Des: pajak, hapus menu sendiri, panggil pelayan, ulasan menu, pre-order
    ("Harganya sudah termasuk pajak?", "cara_pesan_bayar"),
    ("Ada service charge nggak?", "cara_pesan_bayar"),
    ("Saya salah pencet, bisa hapus menu?", "cara_pesan_bayar"),
    ("Gimana cara panggil pelayan dari HP?", "cara_pesan_bayar"),
    ("Di mana saya bisa kasih ulasan menu?", "cara_pesan_bayar"),
    ("Bisa pre-order sambil antre?", "cara_pesan_bayar"),
    ("bisa batal booking?", "info_outlet"),  # batal booking bukan batal pesanan
    ("Siapa presiden Indonesia sekarang?", "di_luar_topik"),
    ("Buatkan kode Python untuk bubble sort", "di_luar_topik"),
    ("Harga saham BBCA hari ini berapa?", "di_luar_topik"),
    ("Resep bikin karedok di rumah gimana?", "di_luar_topik"),
])
def test_rule_router(rules, text, expected):
    result = rules.classify(text)
    assert result.intent == expected and result.intent in INTENTS


def test_off_topic_is_confident_only_with_positive_signal(rules):
    assert rules.classify("Tulis puisi tentang hujan").confidence >= 0.8
    unknown = rules.classify("kenapa langit berwarna biru ya")
    assert unknown.intent == "di_luar_topik" and unknown.confidence < 0.5 and not unknown.ambiguous


@pytest.mark.parametrize("text", ["berapa?", "yang mana?", "bisa?", "gimana caranya?", "how much?"])
def test_vague_questions_are_ambiguous(rules, text):
    assert rules.classify(text).ambiguous


def test_greeting_and_thanks(rules):
    assert rules.classify("Halo kak").greeting == "halo"
    assert rules.classify("Sampurasun!").greeting == "halo"
    assert rules.classify("makasih ya").greeting == "terima_kasih"
    assert rules.classify("halo, harga karedok berapa?").greeting is None


def test_availability_flag(rules):
    assert rules.classify("cobek belut masih ada?").wants_availability
    assert not rules.classify("harga cobek belut berapa?").wants_availability


# --------------------------------------------------------------------------- klien intent Daffa (/ai/intent)
def remote(handler, api_key="kunci-ai") -> RemoteIntentClient:
    return RemoteIntentClient("http://ai.test/ai/intent", api_key=api_key,
                              http_client=httpx.Client(transport=httpx.MockTransport(handler)))


def reply(*intents, ambigu=False):
    """Balasan sesuai kontrak: `{"intents": [{"intent", "confidence"}], "ambigu", "model_versi"}`."""
    body = {"intents": [{"intent": i, "confidence": c} for i, c in intents], "ambigu": ambigu, "model_versi": "uji"}
    return lambda request: httpx.Response(200, json=body)


def test_remote_intent_contract_and_usage(rules):
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["method"], seen["body"] = request.method, json.loads(request.content)
        seen["key"] = request.headers.get("X-API-Key")
        return reply(("cara_pesan_bayar", 0.9))(request)

    result = IntentRouter(rules, remote(handler), 0.6).classify("mau tanya soal tagihan")
    assert seen == {"method": "POST", "body": {"text": "mau tanya soal tagihan"}, "key": "kunci-ai"}
    assert (result.intent, result.source, result.confidence, result.label) == (
        "cara_pesan_bayar", "remote", 0.9, "cara_pesan_bayar")


def test_every_remote_label_maps_to_an_assistant_route():
    assert set(REMOTE_INTENTS.values()) <= set(INTENTS) | {"sapaan"}
    assert set(INTENTS) <= set(REMOTE_INTENTS)  # label asisten adalah bagian dari label Daffa


@pytest.mark.parametrize("label, route, availability", [
    ("ketersediaan_menu", "status_antrean_meja", True),
    ("booking", "info_outlet", False),
    ("status_pesanan", "cara_pesan_bayar", False),
    ("keluhan", "cara_pesan_bayar", False),
    ("menu_harga", "menu_harga", False),
])
def test_remote_labels_are_routed_and_label_is_kept(rules, label, route, availability):
    result = IntentRouter(rules, remote(reply((label, 0.9))), 0.6).classify("pertanyaan apa saja")
    assert (result.intent, result.label, result.wants_availability, result.topical) == (route, label, availability, True)


def test_second_intent_is_accepted_and_first_one_wins(rules):
    result = IntentRouter(rules, remote(reply(("booking", 0.7), ("info_outlet", 0.5))), 0.6).classify("bisa reservasi?")
    assert (result.intent, result.label) == ("info_outlet", "booking")


@pytest.mark.parametrize("handler", [
    lambda request: httpx.Response(500),
    lambda request: httpx.Response(401, json={"detail": "API key tidak valid"}),
    reply(("ngawur", 0.9)),
    reply(),  # daftar intent kosong
    reply(("menu_harga", 0.9), ("info_outlet", 0.7), ("booking", 0.5)),  # lebih dari dua
    lambda request: httpx.Response(200, json={"intent": "menu_harga", "confidence": 0.9}),  # format lama
    lambda request: httpx.Response(200, json={"intents": [{"intent": "menu_harga", "confidence": 0.9}], "ambigu": "ya"}),
    lambda request: httpx.Response(200, text="bukan json"),
    lambda request: (_ for _ in ()).throw(httpx.ConnectTimeout("timeout")),
    lambda request: (_ for _ in ()).throw(httpx.ReadTimeout("lewat 2 detik")),
])
def test_remote_failure_falls_back_to_rules(rules, handler):
    result = IntentRouter(rules, remote(handler), 0.6).classify("Berapa harga karedok?")
    assert (result.intent, result.source, result.label) == ("menu_harga", "rules", None)


def test_api_key_header_is_omitted_when_not_configured(rules):
    seen = {}

    def handler(request):
        seen["has_key"] = "X-API-Key" in request.headers
        return reply(("menu_harga", 0.9))(request)

    IntentRouter(rules, remote(handler, api_key=""), 0.6).classify("harga karedok")
    assert seen == {"has_key": False}


@pytest.mark.parametrize("handler", [reply(("info_outlet", 0.5)), reply(("info_outlet", 0.9), ambigu=True)])
def test_unsure_remote_is_ambiguous_unless_rules_are_sure(rules, handler):
    router = IntentRouter(rules, remote(handler), 0.6)
    vague = router.classify("hmm itu lho")
    assert vague.ambiguous and vague.source == "remote"
    sure = router.classify("Berapa harga karedok?")
    assert (sure.intent, sure.source, sure.ambiguous) == ("menu_harga", "rules", False)


def test_remote_off_topic_cannot_override_restaurant_keywords(rules):
    router = IntentRouter(rules, remote(reply(("di_luar_topik", 0.9))), 0.6)
    kept = router.classify("Berapa harga karedok?")  # aturan menemukan intent restoran: hasil aturan dipakai
    assert (kept.intent, kept.source, kept.topical) == ("menu_harga", "rules", True)
    review = router.classify("Kapan aku bisa kasih ulasan buat menunya?")  # temuan eval: prompt v1 belum kenal ulasan
    assert (review.intent, review.source) == ("cara_pesan_bayar", "rules")
    off = router.classify("siapa presiden pertama indonesia?")
    assert (off.intent, off.source, off.topical) == ("di_luar_topik", "remote", False)


def test_remote_greeting_is_a_greeting_only_without_restaurant_keywords(rules):
    router = IntentRouter(rules, remote(reply(("sapaan", 0.9))), 0.6)
    assert router.classify("mantap kak").greeting == "halo"
    asked = router.classify("Berapa harga karedok?")
    assert (asked.intent, asked.greeting, asked.source) == ("menu_harga", None, "rules")


def test_local_greeting_skips_the_remote_call(rules):
    def handler(request):
        raise AssertionError("classifier tidak boleh dipanggil untuk sapaan murni")

    assert IntentRouter(rules, remote(handler), 0.6).classify("halo").greeting == "halo"


def test_router_mode(rules):
    assert IntentRouter(rules).mode == "rules"
    assert IntentRouter(rules, remote(lambda r: httpx.Response(200))).mode == "remote"


# --------------------------------------------------------------------------- live status
def test_fixture_matches_backend_contract(settings):
    """Bentuk sama dengan contoh `GET /internal/live-status` di docs/kontrak-api.md bagian J."""
    payload = json.loads((settings.fixtures_dir / "live_status.json").read_text(encoding="utf-8"))
    assert payload["status"] == "success"
    data = payload["data"]
    assert set(data) == {"waktu", "restoran", "meja", "antrean", "menu_habis", "booking_hari_ini"}
    assert set(data["meja"]) == {"total", "kosong", "per_area", "kosong_per_kapasitas"}
    assert set(data["antrean"]) == {"grup_menunggu", "orang_menunggu", "estimasi_menit"}
    assert data["menu_habis"][0] == {"menu": "Goreng Belut", "varian": None}
    status = LiveStatusClient("mock", fixtures_dir=settings.fixtures_dir).fetch()
    assert status.meja.kosong == 3 and status.antrean.grup_menunggu == 12
    assert status.time_label == "12.30"  # 05.30 UTC = 12.30 WIB
    assert (status.restoran.jam_buka, status.restoran.jam_tutup) == ("09:00", "18:00")


@pytest.mark.parametrize("name", ["live_status.json", "live_status_lengang.json", "live_status_penuh.json"])
def test_all_fixtures_are_consistent(settings, name):
    status = LiveStatusClient("mock", fixtures_dir=settings.fixtures_dir, fixture_name=name).fetch()
    meja = status.meja
    assert sum(a.kosong for a in meja.per_area.values()) == meja.kosong == sum(meja.kosong_per_kapasitas.values())
    assert sum(a.total for a in meja.per_area.values()) == meja.total == 27


def test_mock_mode_error_fixture_and_missing_file(settings):
    for name in (ERROR_FIXTURE, "tidak_ada.json"):
        with pytest.raises(LiveStatusUnavailable):
            LiveStatusClient("mock", fixtures_dir=settings.fixtures_dir, fixture_name=name).fetch()
    assert not LiveStatusClient("mock", fixtures_dir=settings.fixtures_dir, fixture_name=ERROR_FIXTURE).reachable()


def http_client(handler, **kwargs) -> LiveStatusClient:
    return LiveStatusClient("http", base_url="http://backend.test/", http_client=httpx.Client(transport=httpx.MockTransport(handler)), **kwargs)


def test_http_mode_calls_agreed_endpoint_with_internal_key(settings):
    payload = json.loads((settings.fixtures_dir / "live_status.json").read_text(encoding="utf-8"))
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"], seen["method"], seen["key"] = str(request.url), request.method, request.headers.get("X-API-Key")
        return httpx.Response(200, json=payload)

    status = http_client(handler, api_key="kunci-internal").fetch()
    assert seen == {"url": "http://backend.test/api/v1/internal/live-status", "method": "GET", "key": "kunci-internal"}
    assert [m.menu for m in status.menu_habis] == ["Goreng Belut", "Cobek Belut"]


def test_client_from_settings_uses_internal_api_key(home):
    from tests.conftest import make_settings

    client = LiveStatusClient.from_settings(make_settings(home, LIVE_STATUS_MODE="http", INTERNAL_API_KEY="rahasia",
                                                         BACKEND_BASE_URL="http://localhost:3000"))
    assert client.url == "http://localhost:3000/api/v1/internal/live-status"
    assert client._headers == {"X-API-Key": "rahasia"}


def test_http_mode_accepts_payload_without_envelope(settings):
    payload = json.loads((settings.fixtures_dir / "live_status.json").read_text(encoding="utf-8"))["data"]
    assert http_client(lambda r: httpx.Response(200, json=payload)).fetch().meja.total == 27


@pytest.mark.parametrize("handler", [
    lambda r: httpx.Response(401, json={"status": "fail", "message": "API key tidak valid"}),
    lambda r: httpx.Response(500, json={"status": "error", "message": "Terjadi kesalahan pada server"}),
    lambda r: httpx.Response(200, text="<html>bukan json</html>"),
    lambda r: httpx.Response(200, json={"status": "success", "data": {"meja": {"total": 27}}}),  # tidak sesuai kontrak
    lambda r: (_ for _ in ()).throw(httpx.ConnectError("mati")),
])
def test_http_errors_become_unavailable(handler):
    with pytest.raises(LiveStatusUnavailable):
        http_client(handler).fetch()


def test_optional_fields_may_be_missing(settings, catalog):
    minimal = {"status": "success", "data": {"waktu": "2026-11-22T06:00:00.000Z",
                                             "meja": {"total": 27, "kosong": 5},
                                             "antrean": {"grup_menunggu": 3, "orang_menunggu": 11}}}
    toolbox = Toolbox(http_client(lambda r: httpx.Response(200, json=minimal)), catalog)
    result = toolbox.get_live_status()
    assert result["ok"] and result["restoran"] is None and result["booking_hari_ini"] is None
    text = format_live_status(result)
    assert "13.00 WIB" in text and "Meja kosong: 5 dari 27" in text and "Restoran" not in text and "Estimasi" not in text


def test_personal_fields_from_backend_are_dropped(settings, catalog):
    payload = json.loads((settings.fixtures_dir / "live_status.json").read_text(encoding="utf-8"))
    payload["data"]["antrean"]["daftar"] = [{"nama": "Budi Santoso", "no_hp": "6281234567890", "jumlah_orang": 4}]
    payload["data"]["pelanggan"] = ["Siti"]
    toolbox = Toolbox(http_client(lambda r: httpx.Response(200, json=payload)), catalog)
    dumped = json.dumps(toolbox.get_live_status(), ensure_ascii=False)
    assert "Budi" not in dumped and "6281234567890" not in dumped and "Siti" not in dumped and "daftar" not in dumped
    assert '"grup_menunggu": 12' in dumped and "antrean" in LiveStatus.model_validate(payload["data"]).model_dump()


# --------------------------------------------------------------------------- toolbox
@pytest.fixture
def toolbox(settings, catalog):
    return Toolbox(LiveStatusClient("mock", fixtures_dir=settings.fixtures_dir), catalog)


def test_tool_specs_are_valid_function_declarations():
    assert [s["name"] for s in TOOL_SPECS] == ["get_live_status", "get_menu_availability"]
    assert TOOL_SPECS[1]["parameters"]["required"] == ["item_name"]


def test_get_live_status_resolves_menu_names(toolbox):
    result = toolbox.execute("get_live_status")
    assert result["ok"] and result["meja"]["kosong"] == 3
    assert result["menu_habis"] == [{"menu": "Goreng Belut", "id": "M10", "varian": None},
                                    {"menu": "Cobek Belut", "id": "M11", "varian": None}]
    assert allowed_clock_times(result) == {"12.30", "09:00", "18:00"}
    text = format_live_status(result)
    for fragment in ("12.30 WIB", "sedang buka, jam buka hari ini 09:00–18:00 WIB", "Meja kosong: 3 dari 27",
                     "indoor 2 dari 18, saung 1 dari 9", "kapasitas 6 orang: 0", "12 rombongan (46 orang)",
                     "sekitar 30–40 menit", "Goreng Belut, Cobek Belut", "Booking untuk hari ini: tidak tersedia"):
        assert fragment in text, fragment
    english = format_live_status(result, "en")
    assert "3 of 27" in english and "open now" in english and "6-seat: 0" in english


def test_quiet_fixture_has_no_queue_line_numbers(settings, catalog):
    quiet = Toolbox(LiveStatusClient("mock", fixtures_dir=settings.fixtures_dir, fixture_name="live_status_lengang.json"),
                    catalog).get_live_status()
    text = format_live_status(quiet)
    assert "tidak ada rombongan yang menunggu" in text and "Estimasi" not in text
    assert "Menu yang sedang habis: tidak ada" in text and "masih tersedia, sisa kuota 7 rombongan" in text


def test_get_menu_availability_uses_fuzzy_name_match(toolbox):
    sold_out = toolbox.execute("get_menu_availability", {"item_name": "cobek belut"})
    assert sold_out["items"] == [{"id": "M11", "nama": "Cobek Belut", "available": False, "varian_habis": []}]
    assert "HABIS" in format_availability(sold_out)
    assert toolbox.get_menu_availability("karedokk")["items"][0] == {"id": "M23", "nama": "Karedok", "available": True,
                                                                     "varian_habis": []}
    both = toolbox.get_menu_availability("belut")
    assert {i["id"] for i in both["items"]} == {"M10", "M11"} and not any(i["available"] for i in both["items"])
    assert toolbox.get_menu_availability("sushi") == {"ok": True, "found": False, "query": "sushi"}


def test_sold_out_size_is_reported_per_variant(settings, catalog):
    full = Toolbox(LiveStatusClient("mock", fixtures_dir=settings.fixtures_dir, fixture_name="live_status_penuh.json"),
                   catalog)
    bakakak = full.get_menu_availability("bakakak")
    assert bakakak["items"] == [{"id": "M03", "nama": "Bakakak Ayam Kampung", "available": True, "varian_habis": ["Besar"]}]
    assert "tersedia, kecuali ukuran Besar (habis)" in format_availability(bakakak)
    assert "Bakakak Ayam Kampung (ukuran Besar)" in format_live_status(full.get_live_status())


def test_all_sizes_sold_out_means_unavailable(catalog):
    payload = {"waktu": "2026-12-12T05:45:00Z", "meja": {"total": 27, "kosong": 0},
               "antrean": {"grup_menunggu": 1, "orang_menunggu": 4},
               "menu_habis": [{"menu": "Nila Bakar", "varian": "Sedang"}, {"menu": "Nila Bakar", "varian": "Besar"},
                              {"menu": "Menu Baru Musiman", "varian": None}]}
    toolbox = Toolbox(http_client(lambda r: httpx.Response(200, json=payload)), catalog)
    assert toolbox.get_menu_availability("nila bakar")["items"][0]["available"] is False
    names = [m["menu"] for m in toolbox.get_live_status()["menu_habis"]]
    assert names[-1] == "Menu Baru Musiman"  # nama yang tidak ada di menu.csv tetap dilaporkan apa adanya


def test_tools_report_backend_failure_without_numbers(settings, catalog):
    broken = Toolbox(LiveStatusClient("mock", fixtures_dir=settings.fixtures_dir, fixture_name=ERROR_FIXTURE), catalog)
    assert broken.execute("get_live_status") == {"ok": False, "error": "status_tidak_tersedia"}
    assert broken.execute("get_menu_availability", {"item_name": "karedok"}) == {"ok": False, "error": "status_tidak_tersedia"}
    assert broken.execute("hapus_database") == {"ok": False, "error": "tool_tidak_dikenal"}
