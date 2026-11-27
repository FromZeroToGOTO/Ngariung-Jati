from datetime import date

from sumping_ai.llm.client import LLMClient, LLMError, MockLLM
from sumping_ai.survey.summary_eval import (empty_week, evaluate_summaries, improvement_categories, pick_weeks,
                                            render_report, week_start)
from sumping_ai.survey.weekly_summary import WeeklySummarizer, compute_stats, survey_frame, template_narrative
from tests.test_weekly_summary import contract_rows

WEEK = date(2026, 12, 7)


def frame():
    return survey_frame(contract_rows())


def test_week_selection_and_empty_week():
    df = frame()
    assert week_start(date(2026, 12, 9)) == WEEK
    assert pick_weeks(df, 1) == [WEEK]  # 20 respons, lebih banyak dari minggu 30 Nov (10)
    assert pick_weeks(df, 5) == [date(2026, 11, 30), WEEK]
    assert empty_week(df) == date(2026, 12, 14)
    assert pick_weeks(survey_frame([]), 3) == []


def test_improvement_categories_are_read_from_points():
    assert improvement_categories(["Waktu tunggu (4 dari 5 respons negatif): ...", "Rasa dan makanan (1 dari 5 ...): ..."]) == {
        "waktu_tunggu", "rasa_makanan"}
    assert improvement_categories(["Bukan kategori"]) == set()


def test_template_only_evaluation_meets_project_plan_criteria():
    df = frame()
    rows, summary = evaluate_summaries(WeeklySummarizer(None), df, [WEEK, empty_week(df)])
    assert summary["weeks_with_data"] == 1 and summary["empty_weeks"] == 1
    assert summary["final_valid_rate"] == summary["complaints_from_data_rate"] == summary["empty_ok_rate"] == 1.0
    assert summary["llm_weeks"] == 0 and summary["template_fallbacks"] == 1 and summary["llm_first_attempt_ok_rate"] is None
    assert rows[0]["top_complaints"] == ["waktu_tunggu", "pelayanan", "rasa_makanan"] and rows[1]["empty_ok"]


def test_llm_attempts_and_regeneration_are_counted():
    df = frame()
    stats = compute_stats(df, WEEK)
    good = {"ringkasan": template_narrative(stats)}
    bad = {"ringkasan": template_narrative(stats) + " Banyak pelanggan mengeluhkan kebersihan toilet."}
    mock = MockLLM(responses=[bad, good])
    rows, summary = evaluate_summaries(WeeklySummarizer(LLMClient(mock)), df, [WEEK, empty_week(df)])
    row = rows[0]
    assert row["attempts"] == 2 and not row["first_attempt_ok"] and row["llm_used"] and row["final_valid"]
    assert any("kebersihan" in p for p in row["first_attempt_problems"])
    assert summary["llm_first_attempt_ok_rate"] == 0.0 and summary["llm_accepted_rate"] == 1.0
    assert summary["avg_attempts"] == 2.0 and summary["template_fallbacks"] == 0
    assert len(mock.calls) == 2  # minggu kosong tidak memanggil LLM


def test_llm_failure_is_reported_and_template_still_valid():
    def boom(*args):
        raise LLMError("kuota habis")

    rows, summary = evaluate_summaries(WeeklySummarizer(LLMClient(MockLLM(handler=boom))), frame(), [WEEK])
    assert rows[0]["llm_error"] == "LLMError" and rows[0]["final_valid"] and summary["llm_errors"] == 1


def test_report_renders_metrics_and_demo_warning():
    df = frame()
    rows, summary = evaluate_summaries(WeeklySummarizer(None), df, [WEEK, empty_week(df)])
    meta = {"timestamp": "2026-11-24T10:00:00+07:00", "input": "survey_demo_dari_ulasan.csv", "n_rows": len(df),
            "narrator": "templat (tanpa LLM)", "provider": None, "demo": True}
    text = render_report(meta, rows, summary)
    for fragment in ("Data demo sintetis", "Narasi akhir lolos validasi", "| 2026-12-07 | 20 |", "pesan minggu kosong",
                     "Belum ada data survei untuk minggu ini"):
        assert fragment in text, fragment
    assert "percobaan pertama" not in text.split("## Per minggu")[0]  # baris LLM hanya bila memakai LLM
