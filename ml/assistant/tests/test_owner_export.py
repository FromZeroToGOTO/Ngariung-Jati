import json
from datetime import datetime, timezone

from sumping_ai.reviews.clean import load_raw_files
from sumping_ai.reviews.gmaps_parser import OUTPUT_COLUMNS
from sumping_ai.reviews.owner_export import load_owner_export, original_text, parse_owner_reviews

NOW = datetime(2026, 11, 24, 10, 0, tzinfo=timezone.utc)


def sample():
    """Bentuk mengikuti resource Review di Business Profile API (data buatan, bukan ulasan asli)."""
    return {"reviews": [
        {"name": "accounts/1/locations/2/reviews/AAA", "reviewId": "AAA",
         "reviewer": {"displayName": "Budi Santoso", "profilePhotoUrl": "https://lh3.example/foto.jpg"},
         "starRating": "FIVE", "comment": "Bakakaknya enak, tempatnya adem.", "createTime": "2026-10-03T05:12:00Z",
         "reviewReply": {"comment": "Hatur nuhun!", "updateTime": "2026-10-04T01:00:00Z"}},
        {"reviewId": "BBB", "reviewer": {"displayName": "Siti"}, "starRating": "TWO",
         "comment": "(Translated by Google) Waited too long\n\n(Original)\nNunggu kelamaan", "createTime": "2026-09-20T10:00:00Z"},
        {"reviewId": "CCC", "reviewer": {"isAnonymous": True}, "starRating": "FOUR", "createTime": "2026-08-01T00:00:00Z"},
        {"reviewId": "DDD", "starRating": "STAR_RATING_UNSPECIFIED", "comment": "rating kosong"},
        {"reviewId": "AAA", "starRating": "FIVE", "comment": "duplikat id"},
    ]}


def test_parsing_maps_fields_and_drops_reviewer_identity():
    rows = parse_owner_reviews([sample()], cabang="cabang2", retrieved_at=NOW)
    assert [r["rating"] for r in rows] == [5, 2, 4]  # rating tidak valid dan duplikat dibuang
    assert all(list(r) == OUTPUT_COLUMNS for r in rows)
    first = rows[0]
    assert first["cabang"] == "cabang2" and first["tanggal_ulasan"] == "2026-10" and first["metode"] == "ekspor_pemilik"
    assert first["ada_balasan_pemilik"] == "true" and rows[1]["ada_balasan_pemilik"] == "false"
    assert len(first["review_id"]) == 64 and first["review_id"] != "AAA"
    dumped = json.dumps(rows, ensure_ascii=False)
    assert "Budi" not in dumped and "Siti" not in dumped and "lh3.example" not in dumped
    assert rows[1]["teks_ulasan"] == "Nunggu kelamaan" and rows[2]["teks_ulasan"] == ""


def test_original_text_handles_google_translations():
    assert original_text("(Diterjemahkan oleh Google) Enak\n\n(Asli)\nDelicious") == "Delicious"
    assert original_text("(Translated by Google) Tasty") == "Tasty"
    assert original_text(None) == "" and original_text("Mantap") == "Mantap"


def test_list_payload_folder_loading_and_pipeline_compatibility(tmp_path):
    folder = tmp_path / "takeout" / "Profil Bisnis Google"
    folder.mkdir(parents=True)
    (folder / "reviews.json").write_text(json.dumps(sample()), encoding="utf-8")
    (folder / "reviews-1.json").write_text(json.dumps([{"reviewId": "EEE", "starRating": 3, "comment": "Biasa saja",
                                                         "createTime": "2026-07-07T07:07:07Z"}]), encoding="utf-8")
    rows = parse_owner_reviews(load_owner_export(tmp_path / "takeout"), cabang="cabang1", retrieved_at=NOW)
    assert len(rows) == 4 and {r["cabang"] for r in rows} == {"cabang1"}
    out = tmp_path / "pemilik_cabang1.csv"
    import csv

    with open(out, "w", encoding="utf-8-sig", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=OUTPUT_COLUMNS)
        writer.writeheader()
        writer.writerows(rows)
    raw, warnings = load_raw_files([out])
    assert len(raw) == 4 and set(raw["metode"]) == {"ekspor_pemilik"} and warnings == []
