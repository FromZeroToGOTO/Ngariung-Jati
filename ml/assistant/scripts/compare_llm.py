"""Bandingkan minimal dua model LLM pada set uji yang sama, lalu tulis reports/llm_comparison.md.

Contoh:
    python scripts/compare_llm.py                                   # gemini:$GEMINI_MODEL vs groq:$GROQ_MODEL
    python scripts/compare_llm.py --models gemini:gemini-3.6-flash gemini:gemini-3.5-flash-lite groq:openai/gpt-oss-120b
    python scripts/compare_llm.py --reuse                           # pakai reports/eval_*.json yang sudah ada
    python scripts/compare_llm.py --dry-run                         # uji alur dengan MockLLM (bukan hasil sungguhan)

Laporan yang sudah ada di folder lain (mis. jalur produksi di reports/eval_classifier/) dibandingkan dengan --reports;
model tidak dipanggil. --reuse hanya membaca reports/eval_*.json di folder utama (hasil 24 Nov).
    python scripts/compare_llm.py --reports reports/eval_classifier/prompt_akhir/eval_groq_openai-gpt-oss-120b.json \
        reports/eval_classifier/eval_gemini_gemini-3-5-flash-lite.json

Biaya dihitung dari token terpakai x harga di config/pricing.yaml (diisi manual dari halaman harga resmi).
"""

import argparse
import json
import sys
from datetime import datetime
from pathlib import Path

import yaml

import _bootstrap  # noqa: F401

from sumping_ai.config import ConfigError, get_settings
from sumping_ai.evaluation import (comparison_rows_from_reports, estimate_cost, evaluate_provider, load_eval,
                                   render_comparison, report_stem, write_reports)
from sumping_ai.llm import LLMError


def default_models(settings) -> list[str]:
    models = []
    if settings.gemini_api_key and settings.gemini_model:
        models.append(f"gemini:{settings.gemini_model}")
    if settings.groq_api_key and settings.groq_model:
        models.append(f"groq:{settings.groq_model}")
    return models


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--models", nargs="+", metavar="PROVIDER:MODEL")
    parser.add_argument("--reuse", action="store_true", help="pakai laporan eval JSON yang sudah ada bila tersedia")
    parser.add_argument("--dry-run", action="store_true", help="hanya MockLLM, untuk menguji skrip tanpa API key")
    parser.add_argument("--sleep", type=float, default=0.0, help="jeda detik antarpertanyaan (kuota free tier)")
    parser.add_argument("--limit", type=int)
    parser.add_argument("--out", help="bawaan: reports/llm_comparison.md")
    parser.add_argument("--reports", nargs="+", metavar="JSON",
                        help="bandingkan laporan eval_*.json yang sudah ada (mis. dari reports/eval_classifier/), "
                             "tanpa memanggil model")
    args = parser.parse_args()

    settings = get_settings()
    pricing = (yaml.safe_load(settings.pricing_path.read_text(encoding="utf-8")) or {}).get("models", {}) \
        if settings.pricing_path.exists() else {}
    if args.reports:
        try:
            rows = comparison_rows_from_reports(args.reports, pricing)
        except (OSError, KeyError, ValueError) as exc:
            print(f"Gagal membaca laporan: {exc}", file=sys.stderr)
            return 2
        if len(rows) < 2:
            print("Perlu minimal dua laporan untuk dibandingkan.", file=sys.stderr)
            return 2
        for row in rows:
            print(f"{row['meta']['provider']}:{row['meta']['model']}: memakai {row['source']}")
        return write_comparison(rows, args.out, settings)

    specs = ["mock:mock-1"] if args.dry_run else (args.models or default_models(settings))
    if not args.dry_run and len(specs) < 2:
        print("Perlu minimal dua model. Isi GEMINI_API_KEY + GEMINI_MODEL dan GROQ_API_KEY + GROQ_MODEL di .env, "
              "atau beri --models PROVIDER:MODEL PROVIDER:MODEL. Untuk menguji skrip saja: --dry-run.", file=sys.stderr)
        return 2

    items = load_eval(settings.data_dir / "eval" / "assistant_eval.jsonl")
    if args.limit:
        items = items[:args.limit]

    rows = []
    for spec in specs:
        provider, _, model = spec.partition(":")
        if not model:
            print(f"Format salah: {spec!r} (harus PROVIDER:MODEL)", file=sys.stderr)
            return 2
        cached_path = settings.reports_dir / f"{report_stem(provider, model)}.json"
        if args.reuse and cached_path.exists():
            saved = json.loads(cached_path.read_text(encoding="utf-8"))
            meta, summary = saved["meta"], saved["summary"]
            print(f"{spec}: memakai {cached_path.name}")
        else:
            print(f"{spec}: menjalankan {len(items)} pertanyaan ...")
            try:
                meta, summary, results = evaluate_provider(
                    settings, provider, model, items, use_cache=False, sleep_seconds=args.sleep,
                    progress=lambda d, t, r: print(f"  [{d:>2}/{t}] {'OK ' if r['correct'] else 'GAGAL'} {r['id']}"))
            except (ConfigError, LLMError) as exc:
                print(f"Gagal pada {spec}: {exc}", file=sys.stderr)
                return 2
            write_reports(settings.reports_dir, meta, summary, results)
        rows.append({"meta": meta, "summary": summary, "cost": estimate_cost(summary, pricing.get(meta["model"]))})
    return write_comparison(rows, args.out, settings)


def write_comparison(rows: list[dict], out_arg, settings) -> int:
    out = Path(out_arg) if out_arg else settings.reports_dir / "llm_comparison.md"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(render_comparison(rows, datetime.now().astimezone().isoformat(timespec="seconds")), encoding="utf-8")
    print(f"Laporan perbandingan: {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
