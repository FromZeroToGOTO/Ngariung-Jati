"""Evaluasi asisten pada data/eval/assistant_eval.jsonl.

Contoh:
    python scripts/run_eval.py --provider mock
    python scripts/run_eval.py --provider gemini --sleep 6        # jeda agar tidak melewati kuota free tier
    python scripts/run_eval.py --provider groq --model openai/gpt-oss-120b --judge
    python scripts/run_eval.py --items data/eval/assistant_eval_tambahan.jsonl --out-dir reports/tambahan

Jalur intent produksi (classifier /ai/intent) tanpa kuota classifier: putar ulang jawaban yang disimpan
scripts/eval_intent_routing.py.
    python scripts/run_eval.py --provider groq --intent-cache reports/intent_routing_labels_asisten.jsonl

Nilai ulang laporan dari jawaban tersimpan setelah pencocok fakta atau sumber acuan di set uji diperbaiki (model tidak
dipanggil lagi; laporan .json dan .md ditimpa dan diberi catatan):
    python scripts/run_eval.py --rescore reports/eval_classifier/eval_groq_openai-gpt-oss-120b.json

Hasil: reports/eval_<provider>_<model>.json dan .md
"""

import argparse
import json
import sys
from pathlib import Path

import _bootstrap  # noqa: F401

from sumping_ai.config import ConfigError, get_settings
from sumping_ai.evaluation import (evaluate_provider, load_eval, load_intent_cache, meets_targets,
                                   replay_intent_client, rescore_report, write_reports)
from sumping_ai.llm import LLMError, get_llm_client


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--provider", choices=["gemini", "groq", "mock"], help="bawaan: LLM_PROVIDER")
    parser.add_argument("--model", help="bawaan: GEMINI_MODEL / GROQ_MODEL")
    parser.add_argument("--category", action="append", help="hanya kategori ini (boleh diulang)")
    parser.add_argument("--limit", type=int, help="hanya N pertanyaan pertama")
    parser.add_argument("--sleep", type=float, default=0.0, help="jeda detik antarpertanyaan yang memanggil LLM")
    parser.add_argument("--use-cache", action="store_true", help="pakai cache disk (latensi cache tidak dihitung)")
    parser.add_argument("--tool-mode", choices=["planned", "llm"], help="bawaan: ASSISTANT_TOOL_MODE")
    parser.add_argument("--judge", action="store_true", help="tambahkan skor LLM-as-judge 1-5 (dilaporkan terpisah)")
    parser.add_argument("--judge-provider", choices=["gemini", "groq", "mock"], help="bawaan: sama dengan --provider")
    parser.add_argument("--items", help="file JSONL lain (bawaan: data/eval/assistant_eval.jsonl)")
    parser.add_argument("--only", help="hanya id ini, dipisah koma (mis. Q012,Q040)")
    parser.add_argument("--out-dir", help="bawaan: reports/")
    parser.add_argument("--intent-cache", help="putar ulang jawaban classifier dari reports/intent_routing_labels_<set>.jsonl "
                                               "(jalur produksi tanpa memakai kuota classifier)")
    parser.add_argument("--rescore", metavar="JSON", help="nilai ulang laporan eval_*.json dari jawaban tersimpan dengan "
                                                         "set uji --items terbaru (model tidak dipanggil)")
    args = parser.parse_args()

    settings = get_settings()
    if args.tool_mode:
        settings = settings.with_overrides(assistant_tool_mode=args.tool_mode)
    provider = args.provider or settings.llm_provider
    items_label = args.items or "data/eval/assistant_eval.jsonl"
    items = load_eval(args.items or settings.data_dir / "eval" / "assistant_eval.jsonl")
    if args.rescore:
        report_path = Path(args.rescore)
        report = json.loads(report_path.read_text(encoding="utf-8"))
        meta, summary, results = rescore_report(report, items, items_label=f"`{Path(items_label).as_posix()}`")
        print(meta["rescored_note"])
        return print_summary(summary, *write_reports(report_path.parent, meta, summary, results))
    if args.only:
        wanted = set(args.only.split(","))
        items = [i for i in items if i["id"] in wanted]
    if args.category:
        items = [i for i in items if i["category"] in args.category]
    if args.limit:
        items = items[:args.limit]

    def progress(done: int, total: int, row: dict) -> None:
        mark = "OK " if row["correct"] else "GAGAL"
        print(f"[{done:>2}/{total}] {mark} {row['id']} {row['category']:<24} {row['latency_ms']:>6} ms  {row['provider']}")

    intent_client = intent_note = None
    if args.intent_cache:
        intent_client = replay_intent_client(load_intent_cache(args.intent_cache))
        intent_note = f"classifier diputar ulang dari {args.intent_cache}"

    try:
        judge = get_llm_client(settings, provider=args.judge_provider or provider, use_cache=False) if args.judge else None
        meta, summary, results = evaluate_provider(settings, provider, args.model, items, use_cache=args.use_cache,
                                                   sleep_seconds=args.sleep, judge_llm=judge, progress=progress,
                                                   intent_client=intent_client, intent_note=intent_note)
    except (ConfigError, LLMError) as exc:
        print(f"Gagal: {exc}", file=sys.stderr)
        return 2

    return print_summary(summary, *write_reports(args.out_dir or settings.reports_dir, meta, summary, results))


def print_summary(summary: dict, json_path: Path, md_path: Path) -> int:
    print(f"\nAkurasi {summary['accuracy']:.1%} | sumber {summary['source_precision'] or 0:.1%} | "
          f"refusal recall (luar topik + injection) {summary['refusal_recall_oot_injection'] or 0:.1%} | "
          f"harga karangan {summary['fabricated_prices']} | p50 {summary['latency_p50_ms']} ms | p95 {summary['latency_p95_ms']} ms")
    for name, ok in meets_targets(summary).items():
        print(f"  [{'x' if ok else ' '}] {name}")
    print(f"Laporan: {md_path}\n         {json_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
