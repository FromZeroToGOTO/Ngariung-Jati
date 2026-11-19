"""Ringkasan survei mingguan dari CSV hasil klasifikasi (response_id, tanggal, rating, komentar,
pred_sentiment, pred_categories).

Contoh:
    python scripts/weekly_summary.py --week-start 2026-12-07
    python scripts/weekly_summary.py --week-start 2026-12-07 --input path/ke/hasil_klasifikasi.csv --out reports/ringkasan.json
    python scripts/weekly_summary.py --from-reviews --demo       # buat CSV survei uji dari ulasan demo + label latih
    python scripts/weekly_summary.py --no-llm --week-start ...   # narasi templat, tanpa LLM
"""

import argparse
import json
import sys
from datetime import date
from pathlib import Path

import pandas as pd

import _bootstrap  # noqa: F401

from sumping_ai.config import get_settings
from sumping_ai.llm import get_llm_client
from sumping_ai.survey.weekly_summary import WeeklySummarizer, load_survey, reviews_to_survey


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--week-start", type=date.fromisoformat, help="YYYY-MM-DD (hari pertama minggu)")
    parser.add_argument("--input", help="bawaan: SURVEY_RESULTS_PATH atau data/survey/survey_classified.csv")
    parser.add_argument("--out", help="simpan JSON ke file ini")
    parser.add_argument("--no-llm", action="store_true", help="pakai narasi templat")
    parser.add_argument("--from-reviews", action="store_true",
                        help="konversi reviews_clean.csv + reviews_weak_labels.csv menjadi CSV survei (untuk testing)")
    parser.add_argument("--demo", action="store_true", help="dengan --from-reviews: pakai data/reviews/demo")
    args = parser.parse_args()
    settings = get_settings()
    input_path = Path(args.input) if args.input else settings.survey_results_path

    if args.from_reviews:
        base = settings.reviews_dir / ("demo" if args.demo else "") / "processed"
        clean = pd.read_csv(base / "reviews_clean.csv", keep_default_na=False, encoding="utf-8-sig")
        weak = pd.read_csv(base / "reviews_weak_labels.csv", keep_default_na=False, encoding="utf-8-sig")
        survey = reviews_to_survey(clean, weak)
        input_path = Path(args.input) if args.input else (
            settings.data_dir / "survey" / ("survey_demo_dari_ulasan.csv" if args.demo else "survey_dari_ulasan.csv"))
        input_path.parent.mkdir(parents=True, exist_ok=True)
        survey.to_csv(input_path, index=False, encoding="utf-8-sig")
        print(f"CSV survei uji: {input_path} ({len(survey)} baris, tanggal {survey['tanggal'].min()} s.d. {survey['tanggal'].max()})")
        if not args.week_start:
            return 0

    if not args.week_start:
        parser.error("--week-start wajib diisi")
    if not input_path.exists():
        print(f"File survei tidak ditemukan: {input_path}", file=sys.stderr)
        return 1
    llm = None if args.no_llm else get_llm_client(settings)
    result = WeeklySummarizer(llm).summarize(load_survey(input_path), args.week_start)
    text = json.dumps(result, ensure_ascii=False, indent=2)
    print(text)
    if args.out:
        Path(args.out).parent.mkdir(parents=True, exist_ok=True)
        Path(args.out).write_text(text, encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
