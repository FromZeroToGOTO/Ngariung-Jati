"""Dataset klasifikasi survei (Daffa): validasi, kunci hash, dan pemeriksaan dua pelabel. Tanpa file xlsx asli."""

import pandas as pd
import pytest

from sumping_ai.reviews.survey_dataset import (CATEGORY_COLUMNS, LABEL_COLUMNS, blank_label_sheet,
                                               canonical_test_csv, choose_overlap, label_sheet_problems,
                                               render_agreement_report, render_validation_report, survey_agreement,
                                               validate_dataset)

TEXTS_UJI = [
    "Bakakak ayamnya enak banget, sambalnya juara, pasti balik lagi",
    "Nunggu makanan hampir satu jam, pelayannya juga kurang ramah",
    "Tempatnya adem view sawah, tapi harganya agak mahal untuk porsinya",
    "Toilet kotor dan banyak lalat di meja saung",
    "Parkiran luas, mushola bersih, nasi liwetnya pulen",
    "Antri waiting list lama sekali padahal sudah daftar dari pagi",
]


def _rows(prefix, texts, sumber, split, sentiments):
    rows = []
    for n, (text, s3) in enumerate(zip(texts, sentiments)):
        row = {"id": f"{prefix}_{n:04d}", "sumber": sumber, "split": split, "cabang": "cabang1" if n % 2 else "cabang2",
               "rating": {"positif": 5, "negatif": 1, "campuran": 3}[s3], "teks_ulasan": text,
               "label_3kelas": s3, "label": "positif" if s3 != "negatif" else "negatif",
               "campuran": s3 == "campuran", "konflik_rating": False, "review_hash": f"h{prefix}{n}"}
        row.update({c: 0 for c in CATEGORY_COLUMNS})
        row["kat_rasa_makanan"] = 1
        rows.append(row)
    return rows


@pytest.fixture()
def sheets():
    sent = ["positif", "negatif", "campuran", "negatif", "positif", "negatif"]
    uji = pd.DataFrame(_rows("c1", TEXTS_UJI, "asli", "uji", sent))
    latih = pd.DataFrame(
        _rows("c2", ["Sambel terasinya mantap, karedok segar", "Pelayanan lambat, es teh lama datang"], "asli", "latih",
              ["positif", "negatif"])
        + _rows("s", ["Ikan nila bakarnya gurih dan empuk sekali", "Kecewa, ayamnya alot dan dingin"], "sintetis",
                "latih", ["positif", "negatif"]))
    cadangan = pd.DataFrame(_rows("c3", ["Suasana nyaman cocok untuk keluarga besar"], "asli", "cadangan", ["positif"]))
    return {"uji": uji, "latih": latih, "cadangan": cadangan}


def _check(result, name):
    return next(c for c in result["checks"] if c["nama"].startswith(name))


def test_clean_dataset_passes_and_report_has_no_review_text(sheets):
    result = validate_dataset(sheets)
    assert result["lolos"], [c for c in result["checks"] if c["wajib_nol"] and c["jumlah"]]
    report = render_validation_report(result, source="ml/survei/data/x.xlsx", source_sha256="0" * 64)
    assert "LOLOS" in report and "Rating:" in report
    for text in TEXTS_UJI:
        assert text not in report and text[:25] not in report


def test_synthetic_copy_of_a_test_review_is_reported_as_leakage(sheets):
    leaked = TEXTS_UJI[1].replace("hampir", "nyaris")  # parafrase tipis dari ulasan uji
    sheets["latih"].loc[sheets["latih"]["sumber"] == "sintetis", "teks_ulasan"] = [leaked, "Kecewa, ayamnya alot"]
    result = validate_dataset(sheets)
    check = _check(result, "Kebocoran: data uji mirip data latih sintetis")
    assert not result["lolos"] and check["jumlah"] == 1 and check["id"] == ["c1_0001~s_0000"]


@pytest.mark.parametrize("mutate, check_name", [
    (lambda s: s["uji"].__setitem__("sumber", ["asli"] * 5 + ["sintetis"]), "Data uji bukan ulasan asli"),
    (lambda s: s["uji"].__setitem__("teks_ulasan", TEXTS_UJI[:5] + ["👍👍 !!"]), "Ulasan kosong"),
    (lambda s: s["uji"].__setitem__("teks_ulasan", TEXTS_UJI[:5] + [TEXTS_UJI[0]]), "Duplikat di dalam data uji"),
    (lambda s: s["uji"].__setitem__("teks_ulasan", TEXTS_UJI[:5] + ["Enak, WA saya 0812-3456-7890"]),
     "Sisa pola identitas di teks (kontak)"),
    (lambda s: s["uji"].__setitem__("label", ["negatif"] + ["positif", "negatif", "positif", "negatif", "positif"]),
     "Label uji: label 2 kelas tidak sama"),
    (lambda s: s["uji"].__setitem__("kat_rasa_makanan", [1, 1, 1, 1, 1, 0]), "Label uji: tanpa kategori"),
    (lambda s: s["uji"].__setitem__("campuran", [False] * 6), "Label uji: kolom campuran"),
    (lambda s: s["uji"].__setitem__("id", ["c2_0000"] + [f"c1_{n:04d}" for n in range(1, 6)]), "Id ganda"),
])
def test_each_mandatory_check_fails_the_validation(sheets, mutate, check_name):
    mutate(sheets)
    result = validate_dataset(sheets)
    assert not result["lolos"] and _check(result, check_name)["jumlah"] >= 1


def test_price_with_at_sign_is_not_a_contact(sheets):
    sheets["uji"]["teks_ulasan"] = TEXTS_UJI[:5] + ["Cireng dan pisang goreng @2.500, worth it karena besar"]
    assert _check(validate_dataset(sheets), "Sisa pola identitas di teks (kontak)")["jumlah"] == 0


def test_canonical_csv_ignores_row_order_and_extra_columns_but_not_labels(sheets):
    uji = sheets["uji"]
    base = canonical_test_csv(uji)
    shuffled = uji.sample(frac=1.0, random_state=7).assign(keyakinan="tinggi")
    assert canonical_test_csv(shuffled) == base
    changed = uji.copy()
    changed.loc[0, "kat_harga"] = 1
    assert canonical_test_csv(changed) != base
    assert base.endswith(b"\n") and b"\r\n" not in base


def test_overlap_is_deterministic_and_covers_every_sentiment(sheets):
    uji = pd.concat([sheets["uji"].assign(id=lambda d, k=k: d["id"] + f"_{k}") for k in range(10)], ignore_index=True)
    first = choose_overlap(uji, n=12, seed=42)
    assert first == choose_overlap(uji, n=12, seed=42) and len(first) == len(set(first)) == 12
    picked = uji.set_index("id").loc[first]
    assert set(picked["label_3kelas"]) == {"positif", "negatif", "campuran"}


def test_blank_label_sheet_hides_first_labels_and_rating(sheets):
    sheet = blank_label_sheet(sheets["uji"], ["c1_0002", "c1_0000"])
    assert list(sheet["id"]) == ["c1_0002", "c1_0000"]
    assert "rating" not in sheet.columns
    assert (sheet[LABEL_COLUMNS] == "").all().all()


def _filled(uji, ids):
    return uji.set_index("id").loc[ids, LABEL_COLUMNS].reset_index().assign(catatan="")


def test_label_sheet_problems_catch_incomplete_or_invalid_rows(sheets):
    ids = list(sheets["uji"]["id"])
    filled = _filled(sheets["uji"], ids)
    assert label_sheet_problems(filled, ids) == []
    broken = filled.copy()
    broken.loc[0, "label_3kelas"] = "netral"
    broken.loc[1, "kat_harga"] = None
    broken.loc[2, CATEGORY_COLUMNS] = 0
    broken.loc[3, "label"] = "positif"  # negatif di label_3kelas
    problems = " ".join(label_sheet_problems(broken.drop(index=5), ids))
    for expected in ("1 id hilang", "label_3kelas", "kat_* kosong", "tidak ada kategori", "harus sama"):
        assert expected in problems


def test_agreement_counts_differences_and_report_has_no_text(sheets):
    uji = sheets["uji"]
    ids = list(uji["id"])
    same = survey_agreement(_filled(uji, ids), uji)
    assert same["beda"] == [] and same["baris_sama_persis"] == 6
    assert same["per_label"]["label_3kelas"]["kappa"] == 1.0
    assert same["per_label"]["kat_harga"]["kappa"] is None  # satu nilai saja: kappa tidak terdefinisi

    second = _filled(uji, ids)
    second.loc[0, ["label_3kelas", "label"]] = ["campuran", "positif"]
    second.loc[1, "kat_pelayanan"] = 1
    result = survey_agreement(second, uji)
    assert result["baris_sama_persis"] == 4 and len(result["beda"]) == 2
    assert result["per_label"]["label_3kelas"]["sepakat"] == 5
    report = render_agreement_report(result, first="Daffa", second="Roy", overlap_note="Sampel: 6 ulasan.")
    assert "`c1_0000`" in report and "Cohen's kappa" in report
    assert all(text[:25] not in report for text in TEXTS_UJI)
