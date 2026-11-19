import json

import httpx
import pytest

from sumping_ai.assistant.intent import INTENTS, IntentRouter, RemoteIntentClient, RuleIntentRouter
from sumping_ai.assistant.tools import (ERROR_FIXTURE, TOOL_SPECS, LiveStatus, LiveStatusClient, LiveStatusUnavailable,
                                        Toolbox, format_availability, format_live_status)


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


# --------------------------------------------------------------------------- klien intent Daffa
def remote(handler) -> RemoteIntentClient:
    return RemoteIntentClient("http://ai.test/ai/intent", http_client=httpx.Client(transport=httpx.MockTransport(handler)))


def test_remote_intent_contract_and_usage(rules):
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["method"], seen["body"] = request.method, json.loads(request.content)
        return httpx.Response(200, json={"intent": "cara_pesan_bayar", "confidence": 0.93})

    result = IntentRouter(rules, remote(handler), 0.6).classify("mau tanya soal tagihan")
    assert seen == {"method": "POST", "body": {"text": "mau tanya soal tagihan"}}
    assert (result.intent, result.source, result.confidence) == ("cara_pesan_bayar", "remote", 0.93)


@pytest.mark.parametrize("handler", [
    lambda request: httpx.Response(500),
    lambda request: httpx.Response(200, json={"intent": "ngawur", "confidence": 0.9}),
    lambda request: httpx.Response(200, text="bukan json"),
    lambda request: (_ for _ in ()).throw(httpx.ConnectTimeout("timeout")),
])
def test_remote_failure_falls_back_to_rules(rules, handler):
    result = IntentRouter(rules, remote(handler), 0.6).classify("Berapa harga karedok?")
    assert (result.intent, result.source) == ("menu_harga", "rules")


def test_low_confidence_remote_is_ambiguous_unless_rules_are_sure(rules):
    low = lambda request: httpx.Response(200, json={"intent": "info_outlet", "confidence": 0.2})  # noqa: E731
    router = IntentRouter(rules, remote(low), 0.6)
    assert router.classify("hmm itu lho").ambiguous
    sure = router.classify("Berapa harga karedok?")
    assert (sure.intent, sure.source, sure.ambiguous) == ("menu_harga", "rules", False)


def test_router_mode(rules):
    assert IntentRouter(rules).mode == "rules"
    assert IntentRouter(rules, remote(lambda r: httpx.Response(200))).mode == "remote"


# --------------------------------------------------------------------------- live status
def test_fixture_matches_agreed_contract(settings):
    payload = json.loads((settings.fixtures_dir / "live_status.json").read_text(encoding="utf-8"))
    assert payload == {
        "timestamp": "2026-12-06T12:30:00+07:00",
        "tables": {"total": 27, "empty": 3, "empty_by_capacity": {"2": 1, "4": 2, "6": 0, "8": 0}},
        "queue": {"waiting_groups": 12, "waiting_people": 46, "est_wait_new_group_minutes": 35},
        "menu_unavailable": ["M10", "M11"]}
    status = LiveStatusClient("mock", fixtures_dir=settings.fixtures_dir).fetch()
    assert status.tables.empty == 3 and status.queue.waiting_groups == 12 and status.time_label == "12.30"


def test_mock_mode_error_fixture_and_missing_file(settings):
    for name in (ERROR_FIXTURE, "tidak_ada.json"):
        with pytest.raises(LiveStatusUnavailable):
            LiveStatusClient("mock", fixtures_dir=settings.fixtures_dir, fixture_name=name).fetch()
    assert not LiveStatusClient("mock", fixtures_dir=settings.fixtures_dir, fixture_name=ERROR_FIXTURE).reachable()


def http_client(handler, **kwargs) -> LiveStatusClient:
    return LiveStatusClient("http", base_url="http://backend.test/", http_client=httpx.Client(transport=httpx.MockTransport(handler)), **kwargs)


def test_http_mode_calls_agreed_endpoint(settings):
    payload = json.loads((settings.fixtures_dir / "live_status.json").read_text(encoding="utf-8"))
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"], seen["method"], seen["key"] = str(request.url), request.method, request.headers.get("X-API-Key")
        return httpx.Response(200, json=payload)

    status = http_client(handler, api_key="kunci-backend").fetch()
    assert seen == {"url": "http://backend.test/api/v1/live-status", "method": "GET", "key": "kunci-backend"}
    assert status.menu_unavailable == ["M10", "M11"]


def test_http_mode_accepts_data_envelope(settings):
    payload = json.loads((settings.fixtures_dir / "live_status.json").read_text(encoding="utf-8"))
    assert http_client(lambda r: httpx.Response(200, json={"status": "success", "data": payload})).fetch().tables.total == 27


@pytest.mark.parametrize("handler", [
    lambda r: httpx.Response(500, json={"message": "error"}),
    lambda r: httpx.Response(200, text="<html>bukan json</html>"),
    lambda r: httpx.Response(200, json={"tables": {"total": 27}}),  # tidak sesuai kontrak
    lambda r: (_ for _ in ()).throw(httpx.ConnectError("mati")),
])
def test_http_errors_become_unavailable(handler):
    with pytest.raises(LiveStatusUnavailable):
        http_client(handler).fetch()


def test_personal_fields_from_backend_are_dropped(settings, catalog):
    payload = json.loads((settings.fixtures_dir / "live_status.json").read_text(encoding="utf-8"))
    payload["queue"]["entries"] = [{"name": "Budi Santoso", "phone": "081234567890", "party": 4}]
    payload["customers"] = ["Siti"]
    toolbox = Toolbox(http_client(lambda r: httpx.Response(200, json=payload)), catalog)
    dumped = json.dumps(toolbox.get_live_status(), ensure_ascii=False)
    assert "Budi" not in dumped and "081234567890" not in dumped and "Siti" not in dumped and "entries" not in dumped
    assert "queue" in LiveStatus.model_validate(payload).model_dump() and '"waiting_groups": 12' in dumped


# --------------------------------------------------------------------------- toolbox
@pytest.fixture
def toolbox(settings, catalog):
    return Toolbox(LiveStatusClient("mock", fixtures_dir=settings.fixtures_dir), catalog)


def test_tool_specs_are_valid_function_declarations():
    assert [s["name"] for s in TOOL_SPECS] == ["get_live_status", "get_menu_availability"]
    assert TOOL_SPECS[1]["parameters"]["required"] == ["item_name"]


def test_get_live_status_resolves_menu_names(toolbox):
    result = toolbox.execute("get_live_status")
    assert result["ok"] and result["tables"]["empty"] == 3
    assert result["menu_unavailable"] == [{"id": "M10", "nama": "Goreng Belut"}, {"id": "M11", "nama": "Cobek Belut"}]
    text = format_live_status(result)
    for fragment in ("12.30", "3 dari 27", "12 rombongan (46 orang)", "sekitar 35 menit", "Goreng Belut, Cobek Belut"):
        assert fragment in text
    assert "3 of 27" in format_live_status(result, "en")


def test_get_menu_availability_uses_fuzzy_name_match(toolbox):
    sold_out = toolbox.execute("get_menu_availability", {"item_name": "cobek belut"})
    assert sold_out["items"] == [{"id": "M11", "nama": "Cobek Belut", "available": False}]
    assert "HABIS" in format_availability(sold_out)
    assert toolbox.get_menu_availability("karedokk")["items"][0] == {"id": "M23", "nama": "Karedok", "available": True}
    both = toolbox.get_menu_availability("belut")
    assert {i["id"] for i in both["items"]} == {"M10", "M11"} and not any(i["available"] for i in both["items"])
    assert toolbox.get_menu_availability("sushi") == {"ok": True, "found": False, "query": "sushi"}


def test_tools_report_backend_failure_without_numbers(settings, catalog):
    broken = Toolbox(LiveStatusClient("mock", fixtures_dir=settings.fixtures_dir, fixture_name=ERROR_FIXTURE), catalog)
    assert broken.execute("get_live_status") == {"ok": False, "error": "status_tidak_tersedia"}
    assert broken.execute("get_menu_availability", {"item_name": "karedok"}) == {"ok": False, "error": "status_tidak_tersedia"}
    assert broken.execute("hapus_database") == {"ok": False, "error": "tool_tidak_dikenal"}
