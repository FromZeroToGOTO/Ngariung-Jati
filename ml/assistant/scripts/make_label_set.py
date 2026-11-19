"""Buat file pelabelan manual: 300 ulasan acak bertingkat (rating x bahasa), 50 di antaranya overlap.

Contoh:
    python scripts/make_label_set.py                 # -> labeling/label_roy.csv, label_daffa.csv, label_manifest.json
    python scripts/make_label_set.py --n 300 --overlap 50 --seed 42

Tiap pelabel mendapat 50 baris overlap + setengah dari 250 sisanya (175 baris per file, 300 ulasan unik).
Ulasan yang terpilih dikeluarkan dari data latih (reviews_weak_labels.csv).
"""

import argparse
import json
import sys

import pandas as pd

import _bootstrap  # noqa: F401
from _reviews_cli import add_dir_args, resolve_dirs

from sumping_ai.reviews.sampling import make_label_files


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    add_dir_args(parser)
    parser.add_argument("--n", type=int, default=300)
    parser.add_argument("--overlap", type=int, default=50)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--force", action="store_true", help="timpa file pelabelan yang sudah ada (label yang sudah diisi hilang)")
    args = parser.parse_args()
    dirs = resolve_dirs(args)

    clean_path = dirs.processed / "reviews_clean.csv"
    if not clean_path.exists():
        print(f"Tidak ada {clean_path}. Jalankan scripts/process_reviews.py dulu.", file=sys.stderr)
        return 1
    if (dirs.labeling / "test_set.lock").exists():
        print("Set uji sudah dikunci (labeling/test_set.lock). File pelabelan tidak dibuat ulang.", file=sys.stderr)
        return 3
    targets = [dirs.labeling / name for name in ("label_roy.csv", "label_daffa.csv")]
    if any(t.exists() for t in targets) and not args.force:
        print("File pelabelan sudah ada. Pakai --force hanya bila yakin (label yang sudah diisi akan hilang).", file=sys.stderr)
        return 3

    clean = pd.read_csv(clean_path, keep_default_na=False, encoding="utf-8-sig")
    roy, daffa, manifest = make_label_files(clean, n=args.n, overlap=args.overlap, seed=args.seed)
    roy.to_csv(targets[0], index=False, encoding="utf-8-sig")
    daffa.to_csv(targets[1], index=False, encoding="utf-8-sig")
    (dirs.labeling / "label_manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Ulasan unik untuk set uji: {manifest['n_total']} (diminta {args.n}); overlap {manifest['n_overlap']}")
    print(f"{targets[0]}: {len(roy)} baris\n{targets[1]}: {len(daffa)} baris")
    if manifest["n_total"] < args.n:
        print(f"PERINGATAN: ulasan relevan hanya {manifest['n_total']}, kurang dari {args.n}. Tambah ulasan Cabang 1.")

    weak_path = dirs.processed / "reviews_weak_labels.csv"
    if weak_path.exists():
        weak = pd.read_csv(weak_path, keep_default_na=False, encoding="utf-8-sig")
        kept = weak[~weak["review_id"].isin(set(manifest["test_ids"]))]
        kept.to_csv(weak_path, index=False, encoding="utf-8-sig")
        print(f"Data latih: {len(weak) - len(kept)} ulasan set uji dikeluarkan, sisa {len(kept)} baris")
    return 0


if __name__ == "__main__":
    sys.exit(main())
