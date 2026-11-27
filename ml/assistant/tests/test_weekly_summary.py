import json
from datetime import date

import pandas as pd
import pytest

from sumping_ai.llm.client import LLMClient, LLMError, MockLLM
from sumping_ai.survey.weekly_summary import (EMPTY_MESSAGE, MAX_WORDS, MIN_WORDS, PENDING, WeeklySummarizer,
                                              allowed_numbers, compute_stats, extract_numbers, improvement_points,
                                              load_survey, parse_categories, positive_points, prepare_survey,
                                              reviews_to_survey, survey_frame, template_narrative, validate_narrative)

WEEK = date(2026, 12, 7)


def contract_rows():
    """Survei berbentuk body `POST /ai/survey/summary` (field tabel `surveys`, waktu UTC)."""
    rows = []

    def add(day, rating, sentiment, categories, comment, **aspects):
        rows.append({"rating": rating, "komentar": comment, "sentimen": sentiment, "kategori": categories,
                     "waktu": f"2026-12-{day:02d}T05:00:00.000Z", **aspects})

    for i in range(12):
        add(7 + i % 7, 5, "positif", ["rasa_makanan"], f"Enak sekali {i}", rating_rasa=5)
    for i in range(3):
        add(8, 3, "campuran", ["lainnya"], f"Lumayan {i}")
    add(9, 1, "negatif", ["waktu_tunggu", "pelayanan"], "Nunggu dua jam, dilayani Pak Asep yang jutek. WA saya 081234567890",
        rating_waktu_tunggu=1, rating_pelayanan=1)
    add(9, 2, "negatif", ["waktu_tunggu"], "Antre lama banget")
    add(10, 2, "negatif", ["waktu_tunggu", "rasa_makanan"], "Lama dan sambalnya hambar")
    add(11, 1, "negatif", ["pelayanan"], "Pesanan salah terus")
    add(12, 2, "negatif", ["waktu_tunggu"], "")
    # minggu sebelumnya: 10 respons, 2 negatif
    for i in range(8):
        add(1, 4, "positif", ["rasa_makanan"], f"Minggu lalu enak {i}")
    add(2, 2, "negatif", ["fasilitas_kebersihan"], "Meja kotor")
    add(3, 1, "negatif", ["fasilitas_kebersihan"], "Toilet bau")
    return rows


@pytest.fixture(scope="module")
def survey():
    return survey_frame(contract_rows())


@pytest.fixture(scope="module")
def stats(survey):
    return compute_stats(survey, WEEK)


# --------------------------------------------------------------------------- statistik (pandas)
def test_statistics_are_computed_from_data(stats):
    assert (stats["dari"], stats["sampai"], stats["total"]) == ("2026-12-07", "2026-12-13", 20)
    assert stats["avg_rating"] == pytest.approx(round((12 * 5 + 3 * 3 + 1 + 2 + 2 + 1 + 2) / 20, 2))
    assert stats["sentiment_counts"] == {"positif": 12, "campuran": 3, "negatif": 5} and stats["pending_analysis"] == 0
    assert stats["sentiment_share"] == {"positif": 0.6, "campuran": 0.15, "negatif": 0.25}
    assert stats["complaint_total"] == 5
    assert stats["complaints_by_category"] == {"rasa_makanan": 1, "waktu_tunggu": 4, "pelayanan": 2, "harga": 0, "suasana_tempat": 0,
                                              "fasilitas_kebersihan": 0, "lokasi_akses": 0, "lainnya": 0}
    assert stats["aspect_ratings"] == {"rasa_makanan": 5.0, "waktu_tunggu": 1.0, "pelayanan": 1.0}
    assert stats["praise_total"] == 12 and stats["top_praises"] == [{"category": "rasa_makanan", "count": 12}]


def test_top_three_complaints_with_two_anonymous_quotes(stats):
    top = stats["top_complaints"]
    assert [(c["category"], c["count"]) for c in top] == [("waktu_tunggu", 4), ("pelayanan", 2), ("rasa_makanan", 1)]
    assert all(len(c["quotes"]) <= 2 for c in top) and len(top[0]["quotes"]) == 2
    quotes = " ".join(q for c in top for q in c["quotes"])
    assert "Asep" not in quotes and "081234567890" not in quotes and "[NAMA]" in quotes and "[KONTAK]" in quotes
    assert "fasilitas_kebersihan" not in {c["category"] for c in top}  # keluhan minggu lalu tidak ikut


def test_change_from_previous_period(stats, survey):
    assert stats["changes"] == {"prev_total": 10, "prev_avg_rating": 3.5, "total_delta": 10,
                                "avg_rating_delta": round(stats["avg_rating"] - 3.5, 2), "negative_share_delta_pp": 5.0}
    assert compute_stats(survey, date(2026, 11, 30))["changes"] is None  # tidak ada periode sebelumnya
    custom = compute_stats(survey, date(2026, 12, 9), date(2026, 12, 10))
    assert (custom["sampai"], custom["total"]) == ("2026-12-10", 7)  # 4 positif + 3 negatif pada 9-10 Des


def test_unanalysed_surveys_count_in_total_but_not_in_sentiment():
    rows = contract_rows()[:3] + [{"rating": 4, "komentar": None, "sentimen": None, "kategori": None,
                                   "waktu": "2026-12-08T05:00:00.000Z"}]
    stats = compute_stats(survey_frame(rows), WEEK)
    assert stats["total"] == 4 and stats["pending_analysis"] == 1
    assert stats["sentiment_share"] == {"positif": 1.0, "campuran": 0.0, "negatif": 0.0}
    assert "1 respons belum selesai dianalisis" in template_narrative(stats)


def test_utc_time_is_grouped_by_wib_date():
    frame = survey_frame([{"rating": 5, "sentimen": "positif", "kategori": ["rasa_makanan"], "waktu": "2026-12-06T18:30:00.000Z"}])
    assert frame.at[0, "tanggal"] == date(2026, 12, 7)  # 01.30 WIB tanggal 7
    assert compute_stats(frame, WEEK)["total"] == 1


def test_category_parsing_accepts_common_formats():
    assert parse_categories("rasa_makanan;pelayanan") == ["rasa_makanan", "pelayanan"]
    assert parse_categories("Waktu Tunggu, rasa_makanan") == ["rasa_makanan", "waktu_tunggu"]
    assert parse_categories('["fasilitas_kebersihan", "tidak_dikenal"]') == ["fasilitas_kebersihan"]
    assert parse_categories(["lainnya"]) == ["lainnya"] and parse_categories("") == [] and parse_categories(None) == []


def test_legacy_classified_csv_is_still_supported(tmp_path):
    """CLI menerima CSV hasil klasifikasi lama (response_id, tanggal, pred_sentiment, pred_categories)."""
    legacy = pd.DataFrame([
        {"response_id": "r1", "tanggal": "2026-12-08", "rating": 5, "komentar": "Enak", "pred_sentiment": "positif", "pred_categories": "rasa_makanan"},
        {"response_id": "r2", "tanggal": "2026-12-09", "rating": 1, "komentar": "Lama", "pred_sentiment": "negatif", "pred_categories": "waktu_tunggu"},
        {"response_id": "x1", "tanggal": "bukan tanggal", "rating": 5, "komentar": "", "pred_sentiment": "positif", "pred_categories": ""},
        {"response_id": "x2", "tanggal": "2026-12-08", "rating": 9, "komentar": "", "pred_sentiment": "positif", "pred_categories": ""},
        {"response_id": "x3", "tanggal": "2026-12-08", "rating": 4, "komentar": "", "pred_sentiment": "senang", "pred_categories": ""}])
    path = tmp_path / "survey.csv"
    legacy.to_csv(path, index=False)
    frame = load_survey(path)
    assert len(frame) == 3 and list(frame["sentimen"]) == ["positif", "negatif", PENDING]
    with pytest.raises(ValueError, match="kolom wajib hilang"):
        prepare_survey(legacy.drop(columns=["tanggal"]))


# --------------------------------------------------------------------------- poin deterministik
def test_points_come_only_from_data(stats):
    perbaikan = improvement_points(stats)
    assert len(perbaikan) == 3 and perbaikan[0].startswith("Waktu tunggu (4 dari 5 respons negatif): Pantau waktu tunggu")
    assert "Contoh komentar:" in perbaikan[0] and "Asep" not in " ".join(perbaikan)
    assert not any("ebersihan" in p for p in perbaikan)
    assert positive_points(stats) == ["Rasa dan makanan paling sering dipuji: 12 dari 12 respons positif menyinggung hal ini.",
                                      "Rata-rata nilai aspek rasa dan makanan 5 dari 5."]


def test_points_for_a_week_without_complaints():
    frame = survey_frame([{"rating": 5, "komentar": "ok", "sentimen": "positif", "kategori": ["pelayanan"],
                           "waktu": "2026-12-08T05:00:00Z"} for _ in range(4)])
    stats = compute_stats(frame, WEEK)
    assert improvement_points(stats) == [] and positive_points(stats)[0].startswith("Pelayanan paling sering dipuji")
    summary = template_narrative(stats)
    assert "Tidak ada respons negatif" in summary and validate_narrative(summary, stats) == []


# --------------------------------------------------------------------------- validasi narasi
def test_template_narrative_passes_its_own_validation(stats, survey):
    summary = template_narrative(stats)
    assert validate_narrative(summary, stats) == []
    assert MIN_WORDS <= len(summary.split()) <= MAX_WORDS
    other = compute_stats(survey, date(2026, 11, 30))  # hanya keluhan kebersihan
    assert validate_narrative(template_narrative(other), other) == []


def test_numbers_not_in_statistics_are_rejected(stats):
    summary = template_narrative(stats)
    problems = validate_narrative(summary.replace("20 respons", "45 respons"), stats)
    assert any("angka tidak ada di statistik" in p and "45.0" in p for p in problems)
    assert validate_narrative(summary + " Sebanyak 73% pelanggan ingin kembali.", stats)


def test_complaints_not_in_data_are_rejected(stats):
    summary = template_narrative(stats)
    problems = validate_narrative(summary + " Banyak pelanggan mengeluhkan kebersihan toilet.", stats)
    assert any("fasilitas_kebersihan" in p for p in problems)
    # kategori yang memang dipuji boleh disebut di kalimat pujian
    assert validate_narrative(summary.replace("Ringkasan ini", "Rasa banyak dipuji. Ringkasan ini"), stats) == []


def test_praised_category_cannot_be_turned_into_a_complaint():
    frame = survey_frame([{"rating": 5, "sentimen": "positif", "kategori": ["fasilitas_kebersihan"], "waktu": "2026-12-08T05:00:00Z"},
                          {"rating": 1, "sentimen": "negatif", "kategori": ["rasa_makanan"], "waktu": "2026-12-08T05:00:00Z"}])
    stats = compute_stats(frame, WEEK)
    summary = template_narrative(stats)
    assert validate_narrative(summary, stats) == []
    for complaint in (" Beberapa pelanggan mengeluhkan kebersihan meja.", " Ada keluhan soal kebersihan.",
                      " Kebersihan mengecewakan sebagian tamu."):
        problems = validate_narrative(summary + complaint, stats)
        assert any("fasilitas_kebersihan" in p for p in problems), complaint


def test_length_is_enforced(stats):
    summary = template_narrative(stats)
    assert any("panjang narasi" in p for p in validate_narrative("Terlalu pendek.", stats))
    assert any("panjang narasi" in p for p in validate_narrative(summary + " kata" * 150, stats))


def test_allowed_numbers_cover_statistics(stats):
    allowed = allowed_numbers(stats)
    for value in (20, 5, 12, 3, 60, 15, 25, 4, 2, 1, 10, 3.5, 7, 13, 2026):
        assert float(value) in allowed, value
    assert 45.0 not in allowed
    assert extract_numbers("rating 4,25 dari 5, naik 12,5% (2026-12-07)") == [4.25, 5.0, 12.5, 2026.0, 12.0, 7.0]


# --------------------------------------------------------------------------- summarizer
def llm_narrative(stats, extra=""):
    return {"ringkasan": template_narrative(stats) + extra}


def test_llm_narrative_is_used_when_valid(survey, stats):
    mock = MockLLM(responses=[llm_narrative(stats)])
    result = WeeklySummarizer(LLMClient(mock)).summarize(survey, WEEK)
    assert set(result) == {"ringkasan", "poin_positif", "poin_perbaikan", "model_versi", "statistik"}
    assert result["model_versi"] == "mock:mock-1" and len(mock.calls) == 1 and len(result["poin_perbaikan"]) == 3
    assert result["statistik"]["total"] == 20
    prompt = mock.calls[0]["prompt"]
    assert '"total": 20' in prompt and "waktu_tunggu" in prompt and "Asep" not in prompt  # kutipan sudah anonim


def test_narrative_is_regenerated_when_numbers_do_not_match(survey, stats):
    mock = MockLLM(responses=[llm_narrative(stats, " Kepuasan naik 99 persen."), llm_narrative(stats)])
    result = WeeklySummarizer(LLMClient(mock)).summarize(survey, WEEK)
    assert len(mock.calls) == 2 and "99" not in result["ringkasan"] and result["model_versi"] == "mock:mock-1"
    assert "PERBAIKAN WAJIB" in mock.calls[1]["prompt"] and "99.0" in mock.calls[1]["prompt"]


def test_template_is_used_after_repeated_invalid_narratives(survey, stats):
    bad = llm_narrative(stats, " Pelanggan juga mengeluhkan kebersihan toilet.")
    mock = MockLLM(responses=[bad, bad, bad])
    result = WeeklySummarizer(LLMClient(mock)).summarize(survey, WEEK)
    assert len(mock.calls) == 3 and result["model_versi"] == "templat" and "fasilitas_kebersihan" not in result["ringkasan"]
    assert validate_narrative(result["ringkasan"], stats) == []


def test_template_is_used_when_llm_fails_or_is_absent(survey):
    def boom(*args):
        raise LLMError("kuota habis")

    failed = WeeklySummarizer(LLMClient(MockLLM(handler=boom))).summarize(survey, WEEK)
    offline = WeeklySummarizer(None).summarize(survey, WEEK)
    assert failed["model_versi"] == offline["model_versi"] == "templat"
    assert failed["ringkasan"] == offline["ringkasan"] and MIN_WORDS <= len(offline["ringkasan"].split()) <= MAX_WORDS


def test_default_mock_output_never_reaches_the_user(survey, stats):
    """MockLLM bawaan tidak mengisi `ringkasan`; validasi harus menolaknya dan memakai templat."""
    result = WeeklySummarizer(LLMClient(MockLLM())).summarize(survey, WEEK)
    assert result["model_versi"] == "templat" and validate_narrative(result["ringkasan"], stats) == []


def test_week_without_data(survey):
    mock = MockLLM()
    result = WeeklySummarizer(LLMClient(mock)).summarize(survey, date(2026, 10, 5))
    assert {k: result[k] for k in ("ringkasan", "poin_positif", "poin_perbaikan", "model_versi")} == {
        "ringkasan": EMPTY_MESSAGE, "poin_positif": [], "poin_perbaikan": [], "model_versi": "templat"}
    assert EMPTY_MESSAGE == "Belum ada data survei untuk minggu ini" and mock.calls == []
    assert WeeklySummarizer(None).summarize(survey_frame([]), WEEK)["ringkasan"] == EMPTY_MESSAGE


def test_output_is_json_serializable(survey):
    result = WeeklySummarizer(None).summarize(survey, WEEK)
    assert json.loads(json.dumps(result, ensure_ascii=False, default=str))["statistik"]["total"] == 20


# --------------------------------------------------------------------------- konverter ulasan -> survei
def test_reviews_to_survey_converter():
    clean = pd.DataFrame({"review_id": ["a", "b", "c"]})
    weak = pd.DataFrame({"review_id": ["a", "b", "z"], "tanggal_ulasan": ["2026-10", "", "2026-09"], "rating": [5, 2, 4],
                         "teks_ulasan": ["Enak", "Lama", "x"], "sentimen_lemah": ["positif", "negatif", "positif"],
                         "kategori_lemah": ["rasa_makanan", "waktu_tunggu", "rasa_makanan"]})
    survey = reviews_to_survey(clean, weak)
    assert list(survey.columns) == ["tanggal", "rating", "komentar", "sentimen", "kategori"]
    assert len(survey) == 1 and survey.at[0, "tanggal"].startswith("2026-10-")
    assert 1 <= int(survey.at[0, "tanggal"][-2:]) <= 28
    assert len(prepare_survey(survey.astype(str))) == 1
