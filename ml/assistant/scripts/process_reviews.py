"""Proses ulasan mentah menjadi data bersih + anonim, laporan validasi, kamus data, dan label latih.

Contoh:
    python scripts/process_reviews.py                       # semua file di data/reviews/raw/*.csv
    python scripts/process_reviews.py --weak-labels llm     # kategori label latih dibantu LLM few-shot
    python scripts/process_reviews.py --demo                # uji alur dengan data sintetis

Keluaran:
    data/reviews/processed/reviews_clean.csv
    data/reviews/processed/reviews_weak_labels.csv   (data latih; ulasan set uji dikeluarkan)
    reports/reviews_validation.md
    docs/kamus_data_ulasan.md
"""

import argparse
import json
import sys

import _bootstrap  # noqa: F401
from _reviews_cli import add_dir_args, resolve_dirs

from sumping_ai.config import get_settings
from sumping_ai.llm import get_llm_client
from sumping_ai.reviews.clean import clean_reviews, load_raw_files
from sumping_ai.reviews.data_dictionary import render_data_dictionary
from sumping_ai.reviews.sampling import load_test_ids
from sumping_ai.reviews.validate import render_validation_report, validate_reviews
from sumping_ai.reviews.weak_labels import augment_minority, build_weak_labels, class_shares


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    add_dir_args(parser)
    parser.add_argument("--weak-labels", choices=["auto", "llm", "aturan", "lewati"], default="auto",
                        help="sumber label kategori data latih. auto = llm bila LLM_PROVIDER bukan mock, selain itu aturan")
    parser.add_argument("--augment-if-needed", action="store_true",
                        help="cadangan: bila ada kelas sentimen < 10%% data latih, tambah komentar buatan LLM (sumber=sintetis)")
    args = parser.parse_args()
    dirs = resolve_dirs(args)
    settings = get_settings()

    files = sorted(dirs.raw.glob("*.csv"))
    raw, warnings = load_raw_files(files)
    print(f"File mentah: {len(files)} ({', '.join(f.name for f in files) or '-'}); baris: {len(raw)}")
    for warning in warnings:
        print(f"PERINGATAN: {warning}")

    clean, stats = clean_reviews(raw)
    clean_path = dirs.processed / "reviews_clean.csv"
    clean.to_csv(clean_path, index=False, encoding="utf-8-sig")
    result = validate_reviews(clean, stats, warnings)
    (dirs.reports / "reviews_validation.md").write_text(render_validation_report(result, dirs.note), encoding="utf-8")
    (dirs.docs / "kamus_data_ulasan.md").write_text(render_data_dictionary(clean, dirs.note), encoding="utf-8")
    print(json.dumps({k: v for k, v in stats.items()}, ensure_ascii=False))
    print(f"Data bersih : {clean_path} ({len(clean)} baris)")
    print(f"Validasi    : {dirs.reports / 'reviews_validation.md'} -> {'LOLOS' if result['ok'] else 'TIDAK LOLOS'}")
    print(f"Kamus data  : {dirs.docs / 'kamus_data_ulasan.md'}")
    if len(clean) == 0:
        print("Belum ada ulasan. Jalankan scripts/scrape_gmaps_reviews.py atau isi template manual di data/reviews/raw/.")
        return 1

    mode = args.weak_labels
    if mode == "auto":
        mode = "aturan" if settings.llm_provider == "mock" else "llm"
    if mode != "lewati":
        llm = get_llm_client(settings) if (mode == "llm" or args.augment_if_needed) else None
        test_ids = load_test_ids(dirs.labeling)
        weak = build_weak_labels(clean, exclude_ids=test_ids, llm=llm if mode == "llm" else None)
        shares = class_shares(weak)
        print(f"Label latih : {len(weak)} baris (set uji dikeluarkan: {len(test_ids)}); porsi sentimen {shares}")
        minority = min(shares.values()) if len(weak) else 1.0
        if minority < 0.10:
            if args.augment_if_needed and settings.llm_provider != "mock":
                weak, report = augment_minority(weak, llm)
                (dirs.reports / "augmentasi_data_latih.md").write_text(
                    "# Augmentasi data latih (cadangan)\n\n" + (f"> {dirs.note}\n\n" if dirs.note else "")
                    + "Kelas minoritas < 10% sehingga ditambah komentar buatan LLM, hanya untuk data latih "
                      "(`sumber=sintetis`). Data uji tetap ulasan asli.\n\n```json\n"
                    + json.dumps(report, ensure_ascii=False, indent=2) + "\n```\n", encoding="utf-8")
                print(f"Augmentasi  : {report['ditambah']} -> porsi {report['sesudah']}. CATAT keputusan ini di DECISIONS.md.")
            else:
                print("CATATAN: ada kelas sentimen < 10% data latih. Cadangan: tambah ulasan Cabang 1, atau jalankan "
                      "ulang dengan --augment-if-needed (butuh LLM sungguhan) dan catat di DECISIONS.md.")
        weak_path = dirs.processed / "reviews_weak_labels.csv"
        weak.to_csv(weak_path, index=False, encoding="utf-8-sig")
        print(f"              {weak_path} (kategori dari: {mode})")
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
