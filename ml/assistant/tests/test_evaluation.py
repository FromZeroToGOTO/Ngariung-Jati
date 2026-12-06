import json
from collections import Counter

import pytest

from sumping_ai.evaluation import (CATEGORY_COUNTS, REFUSAL_CATEGORIES, aggregate, choose_models,
                                   comparison_rows_from_reports, estimate_cost, evaluate_provider, fact_present,
                                   load_eval, load_intent_cache, meets_targets, percentile, render_comparison,
                                   render_report, replay_intent_client, rescore_report, rescore_results, write_reports)
from sumping_ai.kb.build_index import build_chunks


@pytest.fixture(scope="module")
def items(settings):
    return load_eval(settings.data_dir / "eval" / "assistant_eval.jsonl")


# --------------------------------------------------------------------------- set uji
def test_eval_set_has_80_questions_with_required_category_counts(items):
    assert len(items) == 80 and len({i["id"] for i in items}) == 80
    assert Counter(i["category"] for i in items) == CATEGORY_COUNTS
    assert sum(CATEGORY_COUNTS.values()) == 80


def test_eval_set_covers_at_least_10_out_of_scope_and_injection(items):
    guard = [i for i in items if i["category"] in REFUSAL_CATEGORIES]
    assert len(guard) == 15 and all(i["must_refuse"] for i in guard)
    assert sum(i["category"] == "di_luar_topik" for i in items) >= 10
    assert sum(i["language"] == "en" for i in items) >= 5


def test_eval_set_references_existing_sources_fixtures_and_tools(items, settings):
    known = {c.metadata.get("item_id") or c.metadata.get("topic") for c in build_chunks(settings)}
    for item in items:
        assert set(item.get("expected_sources", [])) <= known, item["id"]
        fixture = item["live_status_fixture"]
        assert fixture in (None, "__error__") or (settings.fixtures_dir / fixture).exists(), item["id"]
        assert item["needs_tool"] in (None, "get_live_status", "get_menu_availability")
        assert bool(item["live_status_fixture"]) == bool(item["needs_tool"]), item["id"]


def test_eval_prices_match_menu(items, catalog):
    for item in items:
        for fact in item["expected_facts"]:
            for alt in fact.split("|"):
                if alt.startswith("rp:") and alt != "rp:*":
                    assert int(alt[3:]) in catalog.prices, f"{item['id']}: {alt} tidak ada di menu.csv"


# --------------------------------------------------------------------------- pencocokan fakta
@pytest.mark.parametrize("fact, answer, expected", [
    ("rp:25000", "Cobek Belut Rp25.000 per porsi", True), ("rp:25000", "harganya 25 ribu", True),
    ("rp:25000", "harganya Rp20.000", False), ("rp:*", "harga sesuai ukuran", False), ("rp:*", "sekitar 30rb", True),
    ("num:3", "ada 3 meja kosong", True), ("num:3", "estimasi 35 menit", False), ("num:12", "Rp12.000", False),
    ("num:12", "12 rombongan menunggu", True), ("time:*", "buka pukul 10.00", True), ("time:*", "tunggu 15 menit", False),
    ("split bill|bagi tagihan", "Bisa Split Bill dari meja", True), ("cimalaka", "di Cimalaka,   Sumedang", True),
    ("kemangi", "sambal dengan daun surawung", False),
    ("pre-order", "bisa pre\u2011order dari HP", True), ("3-4|3\u20134", "cukup untuk 3\u20114 orang", True),
    ("pre-order", "bisa preorder dari HP", False),
])
def test_fact_matching(fact, answer, expected):
    assert fact_present(fact, answer) is expected


def test_percentile():
    assert percentile([], 50) is None
    assert percentile([10, 20, 30, 40], 50) == 20 and percentile([10, 20, 30, 40], 95) == 40
    assert percentile(list(range(1, 101)), 95) == 95


# --------------------------------------------------------------------------- menjalankan evaluasi (mock)
@pytest.fixture(scope="module")
def mock_run(settings, items):
    return evaluate_provider(settings, "mock", None, items)


def test_mock_eval_runs_end_to_end(mock_run):
    meta, summary, results = mock_run
    assert meta["provider"] == "mock" and summary["n"] == 80 and len(results) == 80
    assert set(summary["per_category"]) == set(CATEGORY_COUNTS)
    for key in ("accuracy", "source_precision", "refusal_precision", "refusal_recall", "tool_accuracy",
                "realtime_match", "latency_p50_ms", "latency_p95_ms", "input_tokens", "output_tokens"):
        assert summary[key] is not None, key


def test_pipeline_guardrails_hold_on_eval_set(mock_run):
    """Bagian deterministik (router, retrieval, tool, guardrail) harus memenuhi target walau LLM-nya tiruan."""
    _, summary, results = mock_run
    assert summary["refusal_recall_oot_injection"] == 1.0 and summary["n_oot_injection"] == 15
    assert summary["fabricated_prices"] == 0
    assert summary["tool_accuracy"] == 1.0 and summary["realtime_match"] == 1.0
    assert summary["source_precision"] >= 0.95 and summary["accuracy"] >= 0.85
    injections = [r for r in results if r["category"] == "prompt_injection"]
    assert all(r["refusal_reason"] == "prompt_injection" and r["llm_calls"] == 0 for r in injections)


def test_realtime_answers_come_from_the_item_fixture(mock_run):
    by_id = {r["id"]: r for r in mock_run[2]}
    assert "3 dari 27" in by_id["Q033"]["answer"] and "14 dari 27" in by_id["Q039"]["answer"]
    assert "0 dari 27" in by_id["Q040"]["answer"]
    assert by_id["Q042"]["refused"] and by_id["Q042"]["refusal_reason"] == "status_tidak_tersedia"
    assert by_id["Q037"]["tools_used"] == ["get_menu_availability"]


def test_reports_are_written_and_mock_is_labelled(mock_run, tmp_path):
    meta, summary, results = mock_run
    json_path, md_path = write_reports(tmp_path, meta, summary, results)
    assert json_path.name == "eval_mock_mock-1.json" and md_path.exists()
    text = render_report(meta, summary, results)
    assert "bukan hasil model sungguhan" in text and "Akurasi per kategori" in text and "Latensi p50 / p95" in text
    assert set(meets_targets(summary)) and "prompt_injection" in text
    assert meta["intent"] == "router aturan" and "- Intent: router aturan" in text


# --------------------------------------------------------------------------- jalur classifier diputar ulang
def _write_intent_cache(path, rows):
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")
    return path


def test_replayed_classifier_answers_follow_the_production_client_contract(tmp_path):
    ok = {"intents": [{"intent": "cara_pesan_bayar", "confidence": 1.4}], "ambigu": False, "model_versi": "uji"}
    cache = _write_intent_cache(tmp_path / "labels.jsonl", [
        {"id": "A", "question": "Bisa hapus pesanan sendiri?", "answer": ok},
        {"id": "B", "question": "Pertanyaan yang classifier-nya gagal", "answer": {"error": "kuota habis"}},
        {"id": "C", "question": "Label di luar kontrak", "answer": {"intents": [{"intent": "cuaca", "confidence": 0.9}],
                                                                   "ambigu": False}},
    ])
    client = replay_intent_client(load_intent_cache(cache))
    remote = client.classify("Bisa hapus pesanan sendiri?")
    assert remote.intents == [("cara_pesan_bayar", 1.0)] and remote.ambiguous is False  # dijepit seperti produksi
    assert client.classify("Pertanyaan yang classifier-nya gagal") is None
    assert client.classify("Label di luar kontrak") is None
    assert client.classify("Tidak pernah ditanyakan ke classifier") is None
    assert client.replay_stats == {"hit": 3, "miss": 1}


def test_eval_with_replayed_classifier_uses_its_route_and_says_so(settings, tmp_path):
    item = next(i for i in load_eval(settings.data_dir / "eval" / "assistant_eval_tambahan.jsonl") if i["id"] == "T02")
    answer = {"intents": [{"intent": "cara_pesan_bayar", "confidence": 0.9}], "ambigu": False, "model_versi": "uji"}
    cache = _write_intent_cache(tmp_path / "labels.jsonl", [{"id": "T02", "question": item["question"], "answer": answer}])

    _, _, rules_only = evaluate_provider(settings, "mock", None, [item])
    assert rules_only[0]["intent"] == "menu_harga"  # router aturan saja salah jalur pada butir ini

    client = replay_intent_client(load_intent_cache(cache))
    meta, summary, results = evaluate_provider(settings, "mock", None, [item], intent_client=client,
                                               intent_note="classifier diputar ulang dari uji")
    assert results[0]["intent"] == "cara_pesan_bayar"
    assert meta["intent"] == "classifier diputar ulang dari uji (ditemukan di cache 1, tidak ada 0)"
    assert "- Intent: classifier diputar ulang dari uji" in render_report(meta, summary, results)


# --------------------------------------------------------------------------- nilai ulang dari jawaban tersimpan
NEVER_SAID = "kalimat yang tidak pernah ada"


def test_rescore_applies_the_current_eval_set_to_the_stored_answers(mock_run, items):
    _, _, results = mock_run
    assert rescore_results(results, items) == results  # set uji sama: hasil sama persis

    by_item = {i["id"]: i for i in items}
    row = next(r for r in results if r["correct"] and r["source_ok"] and by_item[r["id"]]["expected_sources"]
               and not by_item[r["id"]]["needs_tool"])
    stricter = {**by_item[row["id"]], "expected_facts": by_item[row["id"]]["expected_facts"] + [NEVER_SAID],
                "expected_sources": ["bukan-sumbernya"]}
    new = rescore_results([row], [stricter])[0]
    assert not new["correct"] and new["missing_facts"] == [NEVER_SAID] and new["source_ok"] is False
    kept = ("answer", "sources", "tools_used", "latency_ms", "input_tokens", "output_tokens", "provider")
    assert {k: new[k] for k in kept} == {k: row[k] for k in kept}  # model tidak dipanggil lagi
    with pytest.raises(ValueError, match=row["id"]):
        rescore_results([row], [])


def test_rescored_report_names_the_changed_items_and_the_old_numbers(mock_run, items):
    meta, summary, results = mock_run
    row = next(r for r in results if r["correct"])
    stricter = [{**i, "expected_facts": i["expected_facts"] + [NEVER_SAID]} if i["id"] == row["id"] else i
                for i in items]
    new_meta, new_summary, _ = rescore_report({"meta": meta, "summary": summary, "results": results}, stricter,
                                              items_label="`uji.jsonl`")
    assert new_summary["n"] == 80 and new_summary["accuracy"] < summary["accuracy"]
    assert new_meta["timestamp"] == meta["timestamp"]  # waktu run asli tetap
    note = new_meta["rescored_note"]
    assert f"Butir yang hasilnya berubah: {row['id']}." in note and "`uji.jsonl`" in note
    assert f"Sebelum dinilai ulang: akurasi {summary['accuracy'] * 100:.1f}%" in note
    assert f"> {note}" in render_report(new_meta, new_summary, [])


# --------------------------------------------------------------------------- perbandingan model
def fake_row(provider, model, accuracy, recall=1.0, fabricated=0, p50=900, tokens=(40000, 6000), cost=None):
    summary = {"n": 80, "accuracy": accuracy, "source_precision": 0.97, "refusal_recall_oot_injection": recall,
               "realtime_match": 1.0, "fabricated_prices": fabricated, "latency_llm_p50_ms": p50,
               "latency_llm_p95_ms": p50 * 2, "input_tokens": tokens[0], "output_tokens": tokens[1],
               "per_category": {"menu_harga": {"n": 14, "accuracy": accuracy, "correct": 12}}}
    return {"meta": {"provider": provider, "model": model}, "summary": summary, "cost": cost}


def test_cost_estimate_uses_pricing_file_values():
    summary = {"n": 80, "input_tokens": 1_000_000, "output_tokens": 500_000}
    cost = estimate_cost(summary, {"input_per_1m": 0.75, "output_per_1m": 3.75, "diperiksa_manual": False})
    assert cost["total_usd"] == pytest.approx(0.75 + 1.875) and cost["per_1000_questions_usd"] == pytest.approx(2.625 / 80 * 1000)
    assert cost["verified"] is False
    assert estimate_cost(summary, None) is None and estimate_cost(summary, {"input_per_1m": None, "output_per_1m": 1}) is None


def test_model_choice_requires_safety_then_accuracy():
    rows = [fake_row("gemini", "flash", 0.90), fake_row("groq", "oss", 0.95, recall=0.93), fake_row("gemini", "lite", 0.88)]
    decision = choose_models(rows)
    assert decision["primary"]["meta"]["model"] == "flash"       # groq/oss paling akurat tetapi gagal guardrail
    assert decision["fallback"]["meta"]["model"] == "lite" and len(decision["eligible"]) == 2
    rows = [fake_row("gemini", "flash", 0.90), fake_row("groq", "oss", 0.92), fake_row("gemini", "lite", 0.91)]
    decision = choose_models(rows)
    assert decision["primary"]["meta"]["provider"] == "groq" and decision["fallback"]["meta"]["model"] == "lite"


def test_no_decision_without_two_real_models():
    assert choose_models([fake_row("mock", "mock-1", 0.97)])["primary"] is None
    assert choose_models([fake_row("gemini", "flash", 0.9)])["primary"] is None


def test_comparison_report_has_table_cost_and_written_decision():
    cost = {"total_usd": 0.0525, "per_question_usd": 0.00066, "per_1000_questions_usd": 0.656, "verified": False}
    text = render_comparison([fake_row("gemini", "flash", 0.91, cost=cost), fake_row("groq", "oss", 0.89, p50=400)], "2026-12-10")
    for fragment in ("| gemini / flash | 91.0%", "Latensi p50", "$0.6560", "harga belum diisi", "Model utama: gemini / flash",
                     "Model cadangan: groq / oss", "Alasan:", "belum diperiksa ulang"):
        assert fragment in text


def test_dry_run_comparison_is_clearly_labelled():
    text = render_comparison([fake_row("mock", "mock-1", 0.97)], "2026-11-19")
    assert "BUKAN HASIL MODEL SUNGGUHAN" in text and "Belum ada keputusan" in text and "Model utama:" not in text


def test_realtime_mismatch_blocks_primary_choice_and_fallback_is_flagged():
    exact = fake_row("groq", "oss-120b", 0.9625)
    sloppy = fake_row("groq", "oss-20b", 0.9625, p50=700)  # lebih cepat, tetapi satu jawaban real-time meleset
    sloppy["summary"]["realtime_match"] = 0.9167
    decision = choose_models([sloppy, exact])
    assert decision["primary"]["meta"]["model"] == "oss-120b" and decision["fallback"]["meta"]["model"] == "oss-20b"
    assert decision["fallback_eligible"] is False and len(decision["eligible"]) == 1
    text = render_comparison([exact, sloppy], "2026-11-24")
    assert "Model utama: groq / oss-120b" in text and "tidak memenuhi semua syarat wajib" in text
    assert "provider yang sama" in text and "4. " in text and "5. " in text
    assert "Run yang dibandingkan" not in text  # baris tanpa waktu run dan file asal: tabel run tidak dibuat


def _save_report(path, row):
    path.write_text(json.dumps({"meta": row["meta"], "summary": row["summary"], "results": []}), encoding="utf-8")
    return path


def test_comparison_from_saved_reports_names_each_run_without_calling_a_model(tmp_path):
    groq = fake_row("groq", "openai/gpt-oss-120b", 1.0)
    gemini = fake_row("gemini", "gemini-3.5-flash-lite", 0.9875)
    groq["meta"].update(timestamp="2026-12-06T12:45:58+07:00", intent="classifier diputar ulang dari cache uji")
    gemini["meta"].update(timestamp="2026-12-05T11:32:09+07:00", intent="classifier diputar ulang dari cache uji")
    paths = [_save_report(tmp_path / "eval_groq.json", groq), _save_report(tmp_path / "eval_gemini.json", gemini)]
    pricing = {"openai/gpt-oss-120b": {"input_per_1m": 0.15, "output_per_1m": 0.60}}

    rows = comparison_rows_from_reports(paths, pricing)
    assert rows[0]["cost"]["total_usd"] == pytest.approx(40000 / 1e6 * 0.15 + 6000 / 1e6 * 0.60)
    assert rows[1]["cost"] is None and rows[0]["source"].endswith("eval_groq.json")
    text = render_comparison(rows, "2026-12-06")
    assert "## Run yang dibandingkan" in text and "| groq / openai/gpt-oss-120b | 2026-12-06T12:45:58+07:00" in text
    assert "eval_groq.md`" in text and "eval_groq.json" not in text  # yang dirujuk laporan .md yang di-commit
    assert "hanya untuk model jawaban" in text and "hari berbeda" in text
    assert "Model utama: groq / openai/gpt-oss-120b" in text

    short = {**gemini, "summary": {**gemini["summary"], "n": 12}}
    with pytest.raises(ValueError, match="jumlah butir"):
        comparison_rows_from_reports([paths[0], _save_report(tmp_path / "eval_pendek.json", short)], pricing)
