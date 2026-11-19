from datetime import date

import pandas as pd
import pytest

from sumping_ai.llm.client import LLMClient, LLMError, MockLLM
from sumping_ai.survey.weekly_summary import (EMPTY_MESSAGE, MAX_WORDS, MIN_WORDS, WeeklySummarizer, allowed_numbers,
                                              compute_stats, extract_numbers, load_survey, parse_categories,
                                              prepare_survey, reviews_to_survey, template_narrative, validate_narrative)

WEEK = date(2026, 12, 7)


def survey_rows():
    rows = []

    def add(day, rating, sentiment, categories, comment):
        rows.append({"response_id": f"r{len(rows) + 1:03d}", "tanggal": f"2026-12-{day:02d}", "rating": rating,
                     "komentar": comment, "pred_sentiment": sentiment, "pred_categories": categories})

    for i in range(12):
        add(7 + i % 7, 5, "positif", "rasa", f"Enak sekali {i}")
    for i in range(3):
        add(8, 3, "netral", "lainnya", f"Lumayan {i}")
    add(9, 1, "negatif", "waktu_tunggu;pelayanan", "Nunggu dua jam, dilayani Pak Asep yang jutek. WA saya 081234567890")
    add(9, 2, "negatif", "waktu_tunggu", "Antre lama banget")
    add(10, 2, "negatif", '["waktu_tunggu", "rasa"]', "Lama dan sambalnya hambar")
    add(11, 1, "negatif", "pelayanan", "Pesanan salah terus")
    add(12, 2, "negatif", "waktu_tunggu", "")
    # minggu sebelumnya: 10 respons, 2 negatif
    for i in range(8):
        add(1, 4, "positif", "rasa", f"Minggu lalu enak {i}")
    add(2, 2, "negatif", "kebersihan", "Meja kotor")
    add(3, 1, "negatif", "kebersihan", "Toilet bau")
    return rows


@pytest.fixture(scope="module")
def survey():
    return prepare_survey(pd.DataFrame(survey_rows()).astype(str))


@pytest.fixture(scope="module")
def stats(survey):
    return compute_stats(survey, WEEK)


# --------------------------------------------------------------------------- statistik (pandas)
def test_statistics_are_computed_from_data(stats):
    assert (stats["week_start"], stats["week_end"], stats["total"]) == ("2026-12-07", "2026-12-13", 20)
    assert stats["avg_rating"] == pytest.approx((12 * 5 + 3 * 3 + 1 + 2 + 2 + 1 + 2) / 20)
    assert stats["sentiment_counts"] == {"positif": 12, "netral": 3, "negatif": 5}
    assert stats["sentiment_share"] == {"positif": 0.6, "netral": 0.15, "negatif": 0.25}
    assert stats["complaint_total"] == 5
    assert stats["complaints_by_category"] == {"rasa": 1, "waktu_tunggu": 4, "pelayanan": 2, "kebersihan": 0, "lainnya": 0}


def test_top_three_complaints_with_two_anonymous_quotes(stats):
    top = stats["top_complaints"]
    assert [(c["category"], c["count"]) for c in top] == [("waktu_tunggu", 4), ("pelayanan", 2), ("rasa", 1)]
    assert all(len(c["quotes"]) <= 2 for c in top) and len(top[0]["quotes"]) == 2
    quotes = " ".join(q for c in top for q in c["quotes"])
    assert "Asep" not in quotes and "081234567890" not in quotes and "[NAMA]" in quotes and "[KONTAK]" in quotes
    assert "kebersihan" not in {c["category"] for c in top}  # keluhan minggu lalu tidak ikut


def test_change_from_previous_week(stats, survey):
    assert stats["changes"] == {"prev_total": 10, "prev_avg_rating": 3.5, "total_delta": 10,
                                "avg_rating_delta": round(stats["avg_rating"] - 3.5, 2), "negative_share_delta_pp": 5.0}
    assert compute_stats(survey, date(2026, 11, 30))["changes"] is None  # tidak ada minggu sebelumnya


def test_category_parsing_accepts_common_formats():
    assert parse_categories("rasa;pelayanan") == ["rasa", "pelayanan"]
    assert parse_categories("Waktu Tunggu, rasa") == ["rasa", "waktu_tunggu"]
    assert parse_categories('["kebersihan", "tidak_dikenal"]') == ["kebersihan"]
    assert parse_categories(["lainnya"]) == ["lainnya"] and parse_categories("") == [] and parse_categories(None) == []


def test_invalid_rows_and_missing_columns(tmp_path):
    frame = pd.DataFrame(survey_rows()[:3] + [
        {"response_id": "x1", "tanggal": "bukan tanggal", "rating": 5, "komentar": "", "pred_sentiment": "positif", "pred_categories": ""},
        {"response_id": "x2", "tanggal": "2026-12-08", "rating": 9, "komentar": "", "pred_sentiment": "positif", "pred_categories": ""},
        {"response_id": "x3", "tanggal": "2026-12-08", "rating": 4, "komentar": "", "pred_sentiment": "senang", "pred_categories": ""}])
    assert len(prepare_survey(frame.astype(str))) == 3
    with pytest.raises(ValueError, match="kolom wajib hilang"):
        prepare_survey(frame.drop(columns=["pred_sentiment"]))
    path = tmp_path / "survey.csv"
    frame.to_csv(path, index=False)
    assert len(load_survey(path)) == 3


# --------------------------------------------------------------------------- validasi narasi
def good_narrative(stats):
    return template_narrative(stats)


def test_template_narrative_passes_its_own_validation(stats, survey):
    summary, actions = good_narrative(stats)
    assert validate_narrative(summary, actions, stats) == []
    assert MIN_WORDS <= len(summary.split()) <= MAX_WORDS and len(actions) == 3
    for week in (date(2026, 11, 30), date(2026, 12, 14)):  # hanya keluhan kebersihan / minggu kosong
        other = compute_stats(survey, week)
        if other["total"]:
            text, acts = template_narrative(other)
            assert validate_narrative(text, acts, other) == [], week


def test_template_narrative_without_complaints_or_previous_week():
    frame = prepare_survey(pd.DataFrame([{"response_id": f"p{i}", "tanggal": "2026-12-08", "rating": 5, "komentar": "ok",
                                          "pred_sentiment": "positif", "pred_categories": "rasa"} for i in range(4)]).astype(str))
    stats = compute_stats(frame, WEEK)
    summary, actions = template_narrative(stats)
    assert stats["top_complaints"] == [] and validate_narrative(summary, actions, stats) == []
    assert "Tidak ada respons negatif" in summary


def test_numbers_not_in_statistics_are_rejected(stats):
    summary, actions = good_narrative(stats)
    problems = validate_narrative(summary.replace("20 respons", "45 respons"), actions, stats)
    assert any("angka tidak ada di statistik" in p and "45.0" in p for p in problems)
    assert validate_narrative(summary + " Sebanyak 73% pelanggan ingin kembali.", actions, stats)


def test_complaints_not_in_data_are_rejected(stats):
    summary, actions = good_narrative(stats)
    problems = validate_narrative(summary + " Banyak pelanggan mengeluhkan kebersihan toilet.", actions, stats)
    assert any("kebersihan" in p for p in problems)
    problems = validate_narrative(summary, actions[:2] + ["Perbaiki kebersihan meja."], stats)
    assert any("kebersihan" in p for p in problems)


def test_length_and_action_count_are_enforced(stats):
    summary, actions = good_narrative(stats)
    assert any("panjang narasi" in p for p in validate_narrative("Terlalu pendek.", actions, stats))
    assert any("panjang narasi" in p for p in validate_narrative(summary + " kata" * 150, actions, stats))
    assert any("tepat tiga saran" in p for p in validate_narrative(summary, actions[:2], stats))


def test_allowed_numbers_cover_statistics(stats):
    allowed = allowed_numbers(stats)
    for value in (20, 5, 12, 3, 60, 15, 25, 4, 2, 1, 10, 3.5, 7, 13, 2026):
        assert float(value) in allowed, value
    assert 45.0 not in allowed
    assert extract_numbers("rating 4,25 dari 5, naik 12,5% (2026-12-07)") == [4.25, 5.0, 12.5, 2026.0, 12.0, 7.0]


# --------------------------------------------------------------------------- summarizer
def llm_narrative(stats, extra=""):
    summary, actions = template_narrative(stats)
    return {"summary_text": summary + extra, "actions": actions}


def test_llm_narrative_is_used_when_valid(survey, stats):
    mock = MockLLM(responses=[llm_narrative(stats)])
    result = WeeklySummarizer(LLMClient(mock)).summarize(survey, WEEK)
    assert set(result) >= {"week_start", "week_end", "total", "avg_rating", "sentiment_share", "top_complaints",
                           "summary_text", "actions"}
    assert result["generated_by"] == "mock" and len(mock.calls) == 1 and len(result["actions"]) == 3
    assert result["total"] == 20 and result["avg_rating"] == stats["avg_rating"]
    prompt = mock.calls[0]["prompt"]
    assert '"total": 20' in prompt and "waktu_tunggu" in prompt and "Asep" not in prompt  # kutipan sudah anonim


def test_narrative_is_regenerated_when_numbers_do_not_match(survey, stats):
    mock = MockLLM(responses=[llm_narrative(stats, " Kepuasan naik 99 persen."), llm_narrative(stats)])
    result = WeeklySummarizer(LLMClient(mock)).summarize(survey, WEEK)
    assert len(mock.calls) == 2 and "99" not in result["summary_text"] and result["generated_by"] == "mock"
    assert "PERBAIKAN WAJIB" in mock.calls[1]["prompt"] and "99.0" in mock.calls[1]["prompt"]


def test_template_is_used_after_repeated_invalid_narratives(survey, stats):
    bad = llm_narrative(stats, " Pelanggan juga mengeluhkan kebersihan toilet.")
    mock = MockLLM(responses=[bad, bad, bad])
    result = WeeklySummarizer(LLMClient(mock)).summarize(survey, WEEK)
    assert len(mock.calls) == 3 and result["generated_by"] == "template" and "kebersihan" not in result["summary_text"]
    assert validate_narrative(result["summary_text"], result["actions"], stats) == []


def test_template_is_used_when_llm_fails_or_is_absent(survey, stats):
    def boom(*args):
        raise LLMError("kuota habis")

    failed = WeeklySummarizer(LLMClient(MockLLM(handler=boom))).summarize(survey, WEEK)
    offline = WeeklySummarizer(None).summarize(survey, WEEK)
    assert failed["generated_by"] == offline["generated_by"] == "template"
    assert failed["summary_text"] == offline["summary_text"] and MIN_WORDS <= len(offline["summary_text"].split()) <= MAX_WORDS


def test_default_mock_output_never_reaches_the_user(survey, stats):
    """MockLLM bawaan menyalin data mentah; validasi harus menolaknya dan memakai templat."""
    result = WeeklySummarizer(LLMClient(MockLLM())).summarize(survey, WEEK)
    assert result["generated_by"] == "template" and validate_narrative(result["summary_text"], result["actions"], stats) == []


def test_week_without_data(survey):
    mock = MockLLM()
    result = WeeklySummarizer(LLMClient(mock)).summarize(survey, date(2026, 10, 5))
    assert result == {"week_start": "2026-10-05", "week_end": "2026-10-11", "total": 0, "avg_rating": None,
                      "sentiment_share": {}, "top_complaints": [], "summary_text": EMPTY_MESSAGE, "actions": [],
                      "changes": None, "generated_by": "none"}
    assert EMPTY_MESSAGE == "Belum ada data survei untuk minggu ini" and mock.calls == []


def test_output_is_json_serializable(survey):
    import json

    result = WeeklySummarizer(None).summarize(survey, WEEK)
    assert json.loads(json.dumps(result, ensure_ascii=False))["total"] == 20


# --------------------------------------------------------------------------- konverter ulasan -> survei
def test_reviews_to_survey_converter():
    clean = pd.DataFrame({"review_id": ["a", "b", "c"]})
    weak = pd.DataFrame({"review_id": ["a", "b", "z"], "tanggal_ulasan": ["2026-10", "", "2026-09"], "rating": [5, 2, 4],
                         "teks_ulasan": ["Enak", "Lama", "x"], "sentimen_lemah": ["positif", "negatif", "positif"],
                         "kategori_lemah": ["rasa", "waktu_tunggu", "rasa"]})
    survey = reviews_to_survey(clean, weak)
    assert list(survey.columns) == ["response_id", "tanggal", "rating", "komentar", "pred_sentiment", "pred_categories"]
    assert list(survey["response_id"]) == ["a"] and survey.at[0, "tanggal"].startswith("2026-10-")
    assert 1 <= int(survey.at[0, "tanggal"][-2:]) <= 28
    assert len(prepare_survey(survey.astype(str))) == 1
