import csv
import hashlib
import json
from datetime import date, datetime

import pandas as pd
import pytest

from sumping_ai.llm.client import LLMClient, MockLLM
from sumping_ai.reviews import agreement, sampling
from sumping_ai.reviews.anonymize import anonymize_text, find_identity_patterns
from sumping_ai.reviews.clean import (CLEAN_COLUMNS, RAW_COLUMNS, clean_reviews, detect_language, load_raw_files,
                                      normalize_text)
from sumping_ai.reviews.data_dictionary import render_data_dictionary
from sumping_ai.reviews.gmaps_parser import (OUTPUT_COLUMNS, find_relative_date, hash_review_id, load_selectors,
                                             looks_blocked, looks_limited, parse_rating, parse_reviews_html,
                                             relative_to_month)
from sumping_ai.reviews.validate import render_validation_report, validate_reviews
from sumping_ai.reviews.weak_labels import (augment_minority, build_weak_labels, categories_by_llm, categories_by_rules,
                                            class_shares, sentiment_from_rating)
from tests.conftest import PROJECT_ROOT, FIXTURES

RETRIEVED = datetime.fromisoformat("2026-11-22T10:00:00+07:00")


# =========================================================================== parser Google Maps
@pytest.fixture(scope="module")
def selectors():
    return load_selectors(PROJECT_ROOT / "scripts" / "scraper_selectors.yaml")


@pytest.fixture(scope="module")
def parsed(selectors):
    html = (FIXTURES / "gmaps_reviews_sample.html").read_text(encoding="utf-8")
    return parse_reviews_html(html, selectors, cabang="cabang2", retrieved_at=RETRIEVED)


def test_parser_extracts_only_allowed_fields(parsed):
    assert len(parsed) == 4  # 5 kartu utuh, satu ID ganda, satu tanpa rating dilewati
    assert all(list(row) == OUTPUT_COLUMNS for row in parsed)
    first = parsed[0]
    assert first["rating"] == 5 and first["tanggal_relatif"] == "2 bulan lalu" and first["tanggal_ulasan"] == "2026-09"
    assert first["teks_ulasan"] == "Bakakaknya enak banget, bumbunya meresap. Pelayanannya ramah."
    assert first["ada_balasan_pemilik"] is True and first["metode"] == "scraping" and first["cabang"] == "cabang2"
    assert first["waktu_pengambilan"] == "2026-11-22T10:00:00+07:00"


def test_parser_never_stores_reviewer_identity(parsed):
    dumped = json.dumps(parsed, ensure_ascii=False)
    for forbidden in ("Pengulas Contoh", "Sample Reviewer", "Local Guide", "48 ulasan", "contrib", "foto", "example.invalid",
                      "RID-CONTOH", "Terima kasih atas kunjungannya"):
        assert forbidden not in dumped, forbidden
    assert not any(key for key in OUTPUT_COLUMNS if any(w in key for w in ("nama", "name", "foto", "profil", "url")))


def test_review_id_is_sha256_of_page_id(parsed):
    assert parsed[0]["review_id"] == hashlib.sha256(b"RID-CONTOH-0001").hexdigest() == hash_review_id("RID-CONTOH-0001")
    assert len({row["review_id"] for row in parsed}) == 4 and all(len(row["review_id"]) == 64 for row in parsed)


def test_parser_handles_rating_only_whitespace_and_english(parsed):
    second, third, fourth = parsed[1], parsed[2], parsed[3]
    assert second["teks_ulasan"] == "Nunggu meja hampir dua jam, antreannya tidak jelas." and second["rating"] == 2
    assert second["tanggal_ulasan"] == "2025-11" and second["ada_balasan_pemilik"] is False
    assert (third["rating"], third["teks_ulasan"], third["tanggal_relatif"]) == (4, "", "3 minggu lalu")
    assert (fourth["rating"], fourth["tanggal_relatif"], fourth["tanggal_ulasan"]) == (3, "a month ago", "2026-10")


def test_parser_returns_nothing_when_selectors_do_not_match(selectors):
    assert parse_reviews_html("<div><p>halaman lain</p></div>", selectors, cabang="cabang2", retrieved_at=RETRIEVED) == []


@pytest.mark.parametrize("relative, expected", [
    ("2 bulan lalu", "2026-09"), ("sebulan lalu", "2026-10"), ("setahun lalu", "2025-11"), ("3 tahun lalu", "2023-11"),
    ("seminggu lalu", "2026-11"), ("4 minggu lalu", "2026-10"), ("5 hari lalu", "2026-11"), ("kemarin", "2026-11"),
    ("2 jam lalu", "2026-11"), ("Diedit 11 bulan lalu", "2025-12"), ("a year ago", "2025-11"), ("3 weeks ago", "2026-11"),
    ("2 months ago", "2026-09"), ("tidak jelas", ""), ("", ""),
])
def test_relative_date_to_month(relative, expected):
    assert relative_to_month(relative, date(2026, 11, 22)) == expected


def test_relative_date_can_cross_month_and_year():
    assert relative_to_month("5 hari lalu", date(2026, 12, 3)) == "2026-11"
    assert relative_to_month("2 bulan lalu", date(2027, 1, 15)) == "2026-11"


def test_rating_and_date_helpers():
    assert [parse_rating(s) for s in ("5 bintang", "4 stars", "Diberi rating 3,0 dari 5", "1 star", "9 bintang", "")] == [5, 4, 3, 1, None, None]
    assert find_relative_date("Diedit 2 bulan lalu") == "2 bulan lalu" and find_relative_date("Baru") is None


def test_captcha_and_block_pages_are_detected(selectors):
    assert looks_blocked("https://www.google.com/sorry/index?continue=...", "", selectors)
    assert looks_blocked("https://www.google.com/maps", "Sistem kami mendeteksi lalu lintas yang tidak biasa", selectors)
    assert looks_blocked("https://www.google.com/maps", "Our systems have detected unusual traffic", selectors)
    assert not looks_blocked("https://www.google.com/maps/place/x", "Ulasan Terbaru Urutkan", selectors)


def test_limited_view_is_detected_separately_from_blocks(selectors):
    banner = "Lihat ulasan lainnya (265)\nAnda melihat tampilan terbatas dari Google Maps. Lihat lainnya\nLogin"
    assert looks_limited(banner, selectors) and looks_limited("You're seeing a limited view of Google Maps", selectors)
    assert not looks_blocked("https://www.google.com/maps/place/x", banner, selectors)  # bukan CAPTCHA
    assert not looks_limited("Ulasan Terbaru Urutkan", selectors)


def test_selectors_file_has_alternatives_and_blocks_identity(selectors):
    for key in ("consent_buttons", "reviews_tab", "sort_button", "scroll_container", "more_buttons", "review_item",
                "rating", "text", "owner_reply"):
        assert len(selectors[key]) >= 2, key
    assert set(selectors["sort_options"]) == {"relevant", "newest", "highest", "lowest"}
    assert any("contrib" in s for s in selectors["identity_elements"]) and "img" in selectors["identity_elements"]


def test_scraper_script_honours_the_scraping_limits():
    import scrape_gmaps_reviews as scraper

    assert scraper.SCROLL_PAUSE_RANGE == (1.5, 3.5) and scraper.MAX_IDLE_SCROLLS == 8
    assert scraper.with_language("https://www.google.com/maps/place/X/@1,2,3z?entry=ttu") == \
        "https://www.google.com/maps/place/X/@1,2,3z?entry=ttu&hl=id"
    assert scraper.with_language("https://maps.app.goo.gl/abc?hl=en").endswith("hl=id")
    source = (PROJECT_ROOT / "scripts" / "scrape_gmaps_reviews.py").read_text(encoding="utf-8").lower()
    for banned in ("proxy=", "stealth", "user_agent=", "2captcha", "solve_captcha", "threadpool", "asyncio.gather"):
        assert banned not in source, banned


def test_manual_template_has_no_reviewer_identity_columns():
    with open(PROJECT_ROOT / "data" / "reviews" / "raw" / "ulasan_manual_template.csv", encoding="utf-8") as fh:
        header = next(csv.reader(fh))
    assert header == RAW_COLUMNS
    assert not any(word in column for column in header for word in ("nama", "foto", "profil", "link", "url"))


# =========================================================================== anonimisasi
@pytest.mark.parametrize("text, must_not_contain, token", [
    ("Dilayani Pak Asep, ramah banget", "Asep", "[NAMA]"),
    ("makasih teh Rina dan kang dadang", "Rina", "[NAMA]"),
    ("Pelayan bernama Dewi sangat membantu", "Dewi", "[NAMA]"),
    ("WA saya 0812-3456-7890 ya", "0812", "[KONTAK]"),
    ("hubungi +62 857 1234 5678", "857", "[KONTAK]"),
    ("email ke tamu.kecewa@example.com", "example.com", "[KONTAK]"),
    ("follow ig @kuliner_sumedang", "kuliner_sumedang", "[KONTAK]"),
    ("cek instagram: jajan.bareng", "jajan.bareng", "[KONTAK]"),
    ("lihat di https://maps.app.goo.gl/abc123", "goo.gl", "[KONTAK]"),
])
def test_identity_in_review_text_is_masked(text, must_not_contain, token):
    out, counts = anonymize_text(text)
    assert must_not_contain not in out and token in out and sum(counts.values()) >= 1
    assert find_identity_patterns(out) == []  # idempoten: tidak ada sisa pola


@pytest.mark.parametrize("text", [
    "Es teh manis dan teh tawar hangatnya enak", "Pak parkir sigap, bu kasir ramah", "Tempatnya indah dan nyaman",
    "Warung Pengkolan Jati mantap", "Bakakak Ayam Kampung juara, sambalnya pedas", "Harga 25.000 per porsi, nunggu 30 menit",
    "Bawa cucu dan keluarga besar, puas", "cireng dan pisang goreng @2.500, worth it",
])
def test_ordinary_review_text_is_left_alone(text):
    assert anonymize_text(text)[0] == text and find_identity_patterns(text) == []


# =========================================================================== pembersihan
def raw_frame(rows):
    base = {"review_id": "", "cabang": "cabang2", "tanggal_ulasan": "2026-10", "rating": "5", "teks_ulasan": "",
            "bahasa": "", "ada_balasan_pemilik": "false", "catatan_pengumpul": "", "tanggal_relatif": "",
            "metode": "scraping", "waktu_pengambilan": ""}
    return pd.DataFrame([{**base, **row} for row in rows])


def test_normalize_text():
    assert normalize_text("  Enaaaaak   banget!!!!  \n\n 👍👍👍 ") == "Enaak banget!! 👍"
    assert normalize_text("Harga 100000 rupiah") == "Harga 100000 rupiah"
    assert normalize_text(None) == "" and normalize_text(float("nan")) == ""


def test_clean_drops_empty_invalid_and_duplicates():
    long_text = "Makanannya enak sekali dan pelayanannya sangat ramah, tempatnya juga bersih"
    raw = raw_frame([
        {"review_id": "a", "teks_ulasan": long_text},
        {"review_id": "a", "teks_ulasan": "ulasan lain dengan id sama, makanan enak"},        # duplikat id
        {"review_id": "b", "teks_ulasan": long_text.upper() + "!!!"},                           # teks sama
        {"review_id": "c", "teks_ulasan": long_text.replace("sangat ramah", "sangat ramah.")},  # teks sama setelah normalisasi
        {"review_id": "d", "teks_ulasan": long_text + " banget"},                               # sangat mirip
        {"review_id": "e", "teks_ulasan": ""},                                                  # kosong
        {"review_id": "f", "teks_ulasan": "👍👍"},                                               # hanya emoji
        {"review_id": "g", "teks_ulasan": "rasa biasa saja", "rating": "7"},                    # rating tidak valid
        {"review_id": "h", "teks_ulasan": "Enak", "rating": "4"},
        {"review_id": "i", "teks_ulasan": "enak!", "rating": "5"},                              # pendek, teks sama
        {"review_id": "j", "teks_ulasan": "Mantap", "rating": "5"},                             # pendek tapi beda: dipertahankan
    ])
    clean, stats = clean_reviews(raw)
    assert list(clean.columns) == CLEAN_COLUMNS and list(clean["review_id"]) == ["a", "h", "j"]
    assert stats["baris_mentah"] == 11 and stats["baris_bersih"] == 3
    assert (stats["duplikat_id"], stats["duplikat_teks_sama"], stats["duplikat_mirip"]) == (1, 3, 1)
    assert stats["ulasan_kosong"] == 2 and stats["rating_tidak_valid"] == 1 and stats["duplikat_terbuang"] == 5


def test_clean_anonymizes_detects_language_and_flags_irrelevant():
    raw = raw_frame([
        {"review_id": "a", "teks_ulasan": "Dilayani Pak Asep, makanannya enak. WA 081234567890"},
        {"review_id": "b", "teks_ulasan": "The food was great and the staff were friendly", "rating": "4"},
        {"review_id": "c", "teks_ulasan": "Raos pisan sambelna, hatur nuhun", "rating": "5"},
        {"review_id": "d", "teks_ulasan": "Lewat sini waktu mudik ke Cirebon", "rating": "3"},
        {"review_id": "", "teks_ulasan": "Bakakaknya juara", "rating": "5", "metode": "", "bahasa": "ID"},
    ])
    clean, stats = clean_reviews(raw)
    by_id = clean.set_index("review_id")
    assert by_id.at["a", "teks_ulasan"] == "Dilayani Pak [NAMA], makanannya enak. WA [KONTAK]"
    assert stats["nama_dianonimkan"] == 1 and stats["kontak_dianonimkan"] == 1
    assert (by_id.at["b", "bahasa"], by_id.at["c", "bahasa"]) == ("en", "su")
    assert bool(by_id.at["d", "tidak_relevan"]) and not bool(by_id.at["a", "tidak_relevan"])
    generated = clean[clean["teks_ulasan"] == "Bakakaknya juara"].iloc[0]
    assert len(generated["review_id"]) == 64 and generated["metode"] == "manual" and generated["bahasa"] == "id"
    assert set(clean["sumber"]) == {"asli"}


def test_demo_rows_are_never_marked_as_real_reviews():
    clean, _ = clean_reviews(raw_frame([{"review_id": "x", "teks_ulasan": "makanan enak", "metode": "sintetis_demo"}]))
    assert clean.at[0, "sumber"] == "demo_sintetis"


def test_language_detection_for_reviews():
    assert detect_language("Makanannya enak banget dan tempatnya nyaman") == "id"
    assert detect_language("Great food and very friendly staff") == "en"
    assert detect_language("Makanannya enak banget tapi the service was very slow and the place not clean") == "campuran"
    assert detect_language("👍") == "tidak_diketahui"


def test_load_raw_files_drops_reviewer_identity_columns(tmp_path):
    bad = tmp_path / "isian_tim.csv"
    bad.write_text("review_id,cabang,tanggal_ulasan,rating,teks_ulasan,nama_pengulas,link_profil\n"
                   ",cabang2,2026-10,5,Enak sekali makanannya,Budi Santoso,https://maps.google.com/contrib/1\n", encoding="utf-8")
    broken = tmp_path / "salah.csv"
    broken.write_text("kolom_a,kolom_b\n1,2\n", encoding="utf-8")
    raw, warnings = load_raw_files([bad, broken])
    assert len(raw) == 1 and "nama_pengulas" not in raw.columns and "link_profil" not in raw.columns
    assert "Budi" not in raw.to_csv() and raw.at[0, "metode"] == "manual"
    assert any("kolom identitas dibuang" in w for w in warnings) and any("dilewati" in w for w in warnings)


# =========================================================================== validasi & kamus data
def demo_clean(n=420, seed=3):
    import make_demo_reviews

    clean, stats = clean_reviews(pd.DataFrame(make_demo_reviews.generate(n, seed)).astype(str))
    return clean, stats


@pytest.fixture(scope="module")
def clean_and_stats():
    return demo_clean()


def test_pipeline_output_passes_validation(clean_and_stats):
    clean, stats = clean_and_stats
    result = validate_reviews(clean, stats)
    assert result["ok"] and all(value == 0 for value in result["checks"].values())
    assert stats["duplikat_terbuang"] >= 20 and stats["ulasan_kosong"] >= 19 and stats["nama_dianonimkan"] >= 3
    assert result["tidak_relevan"] >= 3 and set(result["rating"]) == {"1", "2", "3", "4", "5"}
    report = render_validation_report(result, "CATATAN UJI")
    for fragment in ("Status: LOLOS", "CATATAN UJI", "Sisa pola identitas", "### Rating", "### Bahasa", "Panjang teks"):
        assert fragment in report


def test_validation_fails_on_residual_identity_duplicates_or_identity_columns(clean_and_stats):
    clean, stats = clean_and_stats
    dirty = clean.copy()
    dirty.at[0, "teks_ulasan"] = "Hubungi Pak Asep di 081234567890"
    dirty.at[1, "teks_ulasan"] = dirty.at[2, "teks_ulasan"]
    dirty["nama_pengulas"] = "x"
    result = validate_reviews(dirty, stats)
    assert not result["ok"]
    assert result["checks"]["sisa_pola_identitas_di_teks"] == 1 and result["checks"]["duplikat_tersisa_teks"] == 1
    assert result["checks"]["kolom_identitas_pengulas"] == 1 and "TIDAK LOLOS" in render_validation_report(result)


def test_validation_of_empty_dataset_is_not_ok():
    empty, stats = clean_reviews(raw_frame([]))
    result = validate_reviews(empty, stats)
    assert not result["ok"] and "Belum ada data ulasan" in render_validation_report(result)


def test_data_dictionary_documents_every_column(clean_and_stats):
    text = render_data_dictionary(clean_and_stats[0])
    for column in CLEAN_COLUMNS + OUTPUT_COLUMNS + ["sentimen_lemah", "kategori_lemah"] + sampling.LABEL_COLUMNS + ["pelabel", "overlap"]:
        assert f"`{column}`" in text, column
    assert "tidak pernah disimpan" in text and "Jumlah baris" in text


# =========================================================================== label lemah
def test_sentiment_from_rating():
    assert [sentiment_from_rating(r) for r in (1, 2, 3, 4, 5)] == ["negatif", "negatif", "netral", "positif", "positif"]


@pytest.mark.parametrize("text, expected", [
    ("Bakakaknya enak tapi nunggu sejam", ["rasa", "waktu_tunggu"]),
    ("Pelayannya ramah, toilet bersih", ["pelayanan", "kebersihan"]),
    ("Parkiran luas", ["lainnya"]),
    ("The staff were rude and the table was dirty", ["pelayanan", "kebersihan"]),
])
def test_rule_categories(text, expected):
    assert categories_by_rules(text) == expected


def test_llm_categories_use_few_shot_json_and_fall_back_per_batch():
    texts = ["Sambalnya hambar", "Toiletnya kotor", "Parkir luas"]
    mock = MockLLM(responses=[{"labels": [{"no": 1, "categories": ["rasa"]},
                                          {"no": 2, "categories": ["kebersihan", "tidak_dikenal"]}]}])
    labeled = categories_by_llm(texts, mock)
    assert labeled == [(["rasa"], "llm"), (["kebersihan"], "llm"), (["lainnya"], "aturan")]
    prompt = mock.calls[0]["prompt"]
    assert "Contoh:" in prompt and "1. Sambalnya hambar" in prompt and mock.calls[0]["json_schema"] is not None
    broken = MockLLM(handler=lambda *a: (_ for _ in ()).throw(RuntimeError("kuota")), max_retries=0)
    assert categories_by_llm(["Sambalnya hambar"], broken) == [(["rasa"], "aturan")]


def test_weak_labels_exclude_test_set_and_irrelevant(clean_and_stats):
    clean, _ = clean_and_stats
    test_ids = set(clean["review_id"].head(40))
    weak = build_weak_labels(clean, exclude_ids=test_ids)
    assert not set(weak["review_id"]) & test_ids
    assert len(weak) == int((~clean["tidak_relevan"].astype(bool) & ~clean["review_id"].isin(test_ids)).sum())
    assert set(weak["sentimen_lemah"]) == {"positif", "netral", "negatif"} and set(weak["sumber_label_kategori"]) == {"aturan"}
    row = weak.iloc[0]
    assert row["sentimen_lemah"] == sentiment_from_rating(row["rating"]) and row["kategori_lemah"]


def test_minority_augmentation_only_adds_marked_synthetic_training_rows():
    weak = pd.DataFrame([{"review_id": f"r{i}", "cabang": "cabang2", "tanggal_ulasan": "2026-10", "rating": 5,
                          "teks_ulasan": f"enak sekali {i}", "bahasa": "id", "sentimen_lemah": "positif",
                          "kategori_lemah": "rasa", "sumber_label_kategori": "aturan", "sumber": "asli"} for i in range(95)]
                        + [{"review_id": f"n{i}", "cabang": "cabang2", "tanggal_ulasan": "2026-10", "rating": 1,
                            "teks_ulasan": f"kecewa {i}", "bahasa": "id", "sentimen_lemah": "negatif",
                            "kategori_lemah": "rasa", "sumber_label_kategori": "aturan", "sumber": "asli"} for i in range(5)])
    mock = LLMClient(MockLLM(handler=lambda prompt, system, schema: {"comments": [f"komentar buatan {n}" for n in range(10)]}))
    out, report = augment_minority(weak, mock, min_share=0.10)
    added = out[out["sumber"] == "sintetis"]
    assert len(added) > 0 and set(added["sentimen_lemah"]) <= {"negatif", "netral"}
    assert report["sesudah"]["negatif"] >= 0.10 and report["sesudah"]["netral"] >= 0.10
    assert (out["sumber"] == "asli").sum() == 100 and all(added["review_id"].str.startswith("sintetis-"))
    balanced, untouched = augment_minority(out, mock, min_share=0.05)
    assert len(balanced) == len(out) and untouched["ditambah"] == {}


# =========================================================================== sampling & file pelabelan
@pytest.fixture(scope="module")
def label_files(clean_and_stats):
    return sampling.make_label_files(clean_and_stats[0], n=300, overlap=50, seed=42)


def test_label_set_is_300_unique_reviews_with_50_overlap(label_files, clean_and_stats):
    roy, daffa, manifest = label_files
    roy_ids, daffa_ids = set(roy["review_id"]), set(daffa["review_id"])
    assert (len(roy), len(daffa)) == (175, 175) and len(roy_ids | daffa_ids) == 300
    assert len(roy_ids & daffa_ids) == 50 == manifest["n_overlap"] == int(roy["overlap"].sum()) == int(daffa["overlap"].sum())
    assert set(manifest["overlap_ids"]) == roy_ids & daffa_ids and len(manifest["test_ids"]) == 300
    assert list(roy.columns) == sampling.LABEL_FILE_COLUMNS and "rating" not in roy.columns
    assert (roy[sampling.LABEL_COLUMNS] == "").all().all()  # kolom label kosong
    clean = clean_and_stats[0]
    irrelevant = set(clean.loc[clean["tidak_relevan"].astype(bool), "review_id"])
    assert not (roy_ids | daffa_ids) & irrelevant


def test_sampling_is_stratified_and_reproducible(clean_and_stats, label_files):
    clean = clean_and_stats[0]
    pool = clean[~clean["tidak_relevan"].astype(bool)]
    sample = pool[pool["review_id"].isin(label_files[2]["test_ids"])]
    for rating in (1, 2, 3, 4, 5):
        population = (pool["rating"] == rating).mean()
        assert abs((sample["rating"] == rating).mean() - population) < 0.03
    again = sampling.make_label_files(clean, n=300, overlap=50, seed=42)[2]
    assert again["test_ids"] == label_files[2]["test_ids"]
    assert sampling.make_label_files(clean, n=300, overlap=50, seed=7)[2]["test_ids"] != label_files[2]["test_ids"]


def test_sampling_takes_everything_when_data_is_small(clean_and_stats):
    small = clean_and_stats[0].head(40)
    small = small[~small["tidak_relevan"].astype(bool)]
    roy, daffa, manifest = sampling.make_label_files(small, n=300, overlap=50)
    assert manifest["n_total"] == len(small) < 300 and len(set(roy["review_id"]) | set(daffa["review_id"])) == len(small)


# =========================================================================== kappa
def test_cohen_kappa_known_values():
    assert agreement.cohen_kappa(list("aabb"), list("aabb")) == 1.0
    assert agreement.cohen_kappa([1, 1, 0, 0], [1, 0, 1, 0]) == 0.0
    # contoh buku teks: po=0.7, pe=0.5 -> kappa=0.4
    a = ["y"] * 20 + ["y"] * 5 + ["n"] * 10 + ["n"] * 15
    b = ["y"] * 20 + ["n"] * 5 + ["y"] * 10 + ["n"] * 15
    assert agreement.cohen_kappa(a, b) == pytest.approx(0.4)
    assert agreement.cohen_kappa([], []) is None and agreement.cohen_kappa([1, 1], [1, 1]) is None
    with pytest.raises(ValueError):
        agreement.cohen_kappa([1], [1, 2])
    assert agreement.interpret_kappa(0.85) == "sangat kuat" and agreement.interpret_kappa(0.5) == "sedang"


def fill_labels(df, clean, flip=()):
    rating = dict(zip(clean["review_id"], clean["rating"].astype(int)))
    out = df.copy()
    for i, row in out.iterrows():
        sentiment = sentiment_from_rating(rating[row["review_id"]])
        if row["review_id"] in flip:
            sentiment = "netral" if sentiment != "netral" else "positif"
        cats = categories_by_rules(row["teks_ulasan"])
        out.at[i, "sentimen"] = sentiment
        for cat in ("rasa", "waktu_tunggu", "pelayanan", "kebersihan", "lainnya"):
            out.at[i, f"kat_{cat}"] = "1" if cat in cats else "0"
    return out


def test_agreement_report_on_overlap(label_files, clean_and_stats):
    roy, daffa, manifest = label_files
    clean = clean_and_stats[0]
    flipped = set(manifest["overlap_ids"][:6])
    result = agreement.compute_agreement(fill_labels(roy, clean), fill_labels(daffa, clean, flip=flipped))
    assert result["n_overlap"] == 50 and result["n_disagreement_rows"] == 6
    assert result["per_label"]["sentimen"]["n"] == 50 and result["per_label"]["sentimen"]["agreement"] == 0.88
    assert 0.5 < result["per_label"]["sentimen"]["kappa"] < 1.0 and result["per_label"]["kat_rasa"]["agreement"] == 1.0
    assert set(result["disagreements"]["review_id"]) == flipped and "sentimen_roy" in result["disagreements"].columns
    report = agreement.render_agreement_report(result)
    assert "Cohen's kappa" in report and "| sentimen | 50 | 88.0% |" in report and "kat_kebersihan" in report


def test_agreement_with_unfilled_labels_reports_not_filled(label_files):
    result = agreement.compute_agreement(label_files[0], label_files[1])
    assert result["per_label"]["sentimen"] == {"n": 0, "agreement": None, "kappa": None, "interpretasi": "belum diisi"}


# =========================================================================== gabung label & kunci
def test_merge_requires_complete_labels_and_resolved_disagreements(label_files, clean_and_stats):
    roy, daffa, manifest = label_files
    clean = clean_and_stats[0]
    with pytest.raises(ValueError, match="Label belum lengkap"):
        sampling.merge_labels(roy, daffa, clean)
    flipped = set(manifest["overlap_ids"][:3])
    roy_f, daffa_f = fill_labels(roy, clean), fill_labels(daffa, clean, flip=flipped)
    with pytest.raises(ValueError, match="3 baris overlap masih berbeda"):
        sampling.merge_labels(roy_f, daffa_f, clean)
    merged = sampling.merge_labels(roy_f, daffa_f, clean, tie_break="roy")
    assert len(merged) == 300 and list(merged.columns) == sampling.LOCKED_COLUMNS
    assert merged["pelabel"].value_counts().to_dict() == {"roy": 128, "daffa": 125, "roy+daffa": 47}
    resolved = roy_f[roy_f["review_id"].isin(flipped)]
    by_discussion = sampling.merge_labels(roy_f, daffa_f, clean, resolved=resolved)
    assert (by_discussion["pelabel"] == "disepakati").sum() == 3
    assert set(merged["sentimen"]) <= {"positif", "netral", "negatif"} and merged["kat_rasa"].isin([0, 1]).all()


def test_lock_detects_any_change_to_the_test_set(tmp_path, label_files, clean_and_stats):
    roy, daffa, _ = label_files
    clean = clean_and_stats[0]
    merged = sampling.merge_labels(fill_labels(roy, clean), fill_labels(daffa, clean), clean)
    test_path, lock_path = tmp_path / "test_set_locked.csv", tmp_path / "test_set.lock"
    with pytest.raises(sampling.LockError, match="File kunci tidak ada"):
        sampling.verify_lock(test_path)
    merged.to_csv(test_path, index=False, encoding="utf-8-sig")
    lock = sampling.write_lock(test_path, lock_path)
    assert lock["n_rows"] == 300 and lock["sha256"] == hashlib.sha256(test_path.read_bytes()).hexdigest()
    assert sampling.verify_lock(test_path)["sha256"] == lock["sha256"]
    assert len(sampling.load_locked_test_set(test_path)) == 300
    merged.at[0, "sentimen"] = "negatif" if merged.at[0, "sentimen"] != "negatif" else "positif"
    merged.to_csv(test_path, index=False, encoding="utf-8-sig")
    with pytest.raises(sampling.LockError, match="berubah sejak dikunci"):
        sampling.load_locked_test_set(test_path)


def test_test_ids_come_from_manifest(tmp_path):
    assert sampling.load_test_ids(tmp_path) == set()
    (tmp_path / "label_manifest.json").write_text(json.dumps({"test_ids": ["a", "b"]}), encoding="utf-8")
    assert sampling.load_test_ids(tmp_path) == {"a", "b"}


# =========================================================================== direktori CLI
def test_custom_reports_dir_keeps_data_dictionary_out_of_repo_docs(tmp_path, monkeypatch):
    import argparse

    import _reviews_cli

    monkeypatch.setattr(_reviews_cli, "get_settings", lambda: make_settings_for_cli(tmp_path))
    args = argparse.Namespace(demo=False, data_dir=str(tmp_path / "d"), reports_dir=str(tmp_path / "r"))
    dirs = _reviews_cli.resolve_dirs(args)
    assert dirs.docs == dirs.reports == tmp_path / "r" and dirs.raw == tmp_path / "d" / "raw"
    default = _reviews_cli.resolve_dirs(argparse.Namespace(demo=False, data_dir=None, reports_dir=None))
    assert default.docs == tmp_path / "home" / "docs"


def make_settings_for_cli(tmp_path):
    from tests.conftest import make_settings

    return make_settings(tmp_path / "home")
