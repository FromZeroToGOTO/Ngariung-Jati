"""Hitung Cohen's kappa pada 50 baris overlap (sentimen dan tiap kategori).

Contoh:
    python scripts/check_agreement.py     # -> reports/label_agreement.md, labeling/overlap_disagreements.csv
"""

import argparse
import sys

import pandas as pd

import _bootstrap  # noqa: F401
from _reviews_cli import add_dir_args, resolve_dirs

from sumping_ai.reviews.agreement import compute_agreement, render_agreement_report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    add_dir_args(parser)
    args = parser.parse_args()
    dirs = resolve_dirs(args)

    paths = [dirs.labeling / "label_roy.csv", dirs.labeling / "label_daffa.csv"]
    if not all(p.exists() for p in paths):
        print("File pelabelan belum ada. Jalankan scripts/make_label_set.py dulu.", file=sys.stderr)
        return 1
    roy, daffa = (pd.read_csv(p, dtype=str, keep_default_na=False, encoding="utf-8-sig") for p in paths)
    result = compute_agreement(roy, daffa)
    report = dirs.reports / "label_agreement.md"
    report.write_text(render_agreement_report(result, dirs.note), encoding="utf-8")
    result["disagreements"].to_csv(dirs.labeling / "overlap_disagreements.csv", index=False, encoding="utf-8-sig")

    filled = max(row["n"] for row in result["per_label"].values())
    print(f"Overlap: {result['n_overlap']} baris; terisi kedua pelabel: {filled}; berbeda: {result['n_disagreement_rows']}")
    for column, row in result["per_label"].items():
        print(f"  {column:<18} kappa={row['kappa']}  sepakat={row['agreement']}  ({row['interpretasi']})")
    print(f"Laporan: {report}")
    if filled == 0:
        print("Label overlap belum diisi; kappa belum bisa dihitung.")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
