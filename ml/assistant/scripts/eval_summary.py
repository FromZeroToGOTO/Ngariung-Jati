"""Evaluasi ringkasan survei mingguan pada beberapa minggu + satu minggu tanpa data.

Contoh:
    python scripts/eval_summary.py --no-llm                      # narasi templat saja
    python scripts/eval_summary.py --provider gemini --max-weeks 8
    python scripts/eval_summary.py --input data/survey/survey_dari_ulasan.csv --provider gemini

Hasil: reports/eval_ringkasan_<penulis>.md dan .json
"""

import argparse
import json
import re
import sys
from datetime import datetime
from pathlib import Path

import _bootstrap  # noqa: F401

from sumping_ai.config import get_settings
from sumping_ai.llm import get_llm_client
from sumping_ai.survey.summary_eval import empty_week, evaluate_summaries, pick_weeks, render_report
from sumping_ai.survey.weekly_summary import WeeklySummarizer, load_survey


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--input", help="bawaan: data/survey/survey_demo_dari_ulasan.csv")
    parser.add_argument("--provider", choices=["gemini", "groq", "mock"], help="bawaan: LLM_PROVIDER")
    parser.add_argument("--model", help="bawaan: GEMINI_MODEL / GROQ_MODEL")
    parser.add_argument("--no-llm", action="store_true", help="hanya narasi templat")
    parser.add_argument("--max-weeks", type=int, default=8, help="jumlah minggu dengan respons terbanyak")
    parser.add_argument("--out-dir", help="bawaan: reports/")
    args = parser.parse_args()

    settings = get_settings()
    input_path = Path(args.input) if args.input else settings.data_dir / "survey" / "survey_demo_dari_ulasan.csv"
    if not input_path.exists():
        print(f"File survei tidak ditemukan: {input_path}", file=sys.stderr)
        return 1
    df = load_survey(input_path)
    weeks = pick_weeks(df, args.max_weeks) + [empty_week(df)]

    llm, narrator, stem = None, "templat (tanpa LLM)", "templat"
    if not args.no_llm:
        provider = args.provider or settings.llm_provider
        llm = get_llm_client(settings, provider=provider, model=args.model, use_cache=False)
        narrator = f"{provider} / {llm.model_name}" + (" (LLM tiruan, bukan model sungguhan)" if provider == "mock" else "")
        stem = re.sub(r"[^a-zA-Z0-9]+", "-", f"{provider}_{llm.model_name}").strip("-")

    rows, summary = evaluate_summaries(WeeklySummarizer(llm), df, weeks)
    meta = {"timestamp": datetime.now().astimezone().isoformat(timespec="seconds"), "input": input_path.name,
            "n_rows": len(df), "narrator": narrator, "provider": None if llm is None else (args.provider or settings.llm_provider),
            "demo": "demo" in input_path.name}
    out_dir = Path(args.out_dir) if args.out_dir else settings.reports_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    md_path, json_path = out_dir / f"eval_ringkasan_{stem}.md", out_dir / f"eval_ringkasan_{stem}.json"
    md_path.write_text(render_report(meta, rows, summary), encoding="utf-8")
    json_path.write_text(json.dumps({"meta": meta, "summary": summary, "weeks": rows}, ensure_ascii=False, indent=1,
                                    default=str), encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False, indent=1))
    print(f"Laporan: {md_path}\n         {json_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
