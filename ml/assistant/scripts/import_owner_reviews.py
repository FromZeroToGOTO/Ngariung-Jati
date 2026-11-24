"""Impor ulasan dari ekspor pemilik Google Business Profile ke data/reviews/raw/.

Pengganti scraping bila Google Maps hanya menampilkan "tampilan terbatas". Nama, foto, dan profil pengulas
tidak pernah dibaca; ID ulasan disimpan sebagai hash. Hasil masuk .gitignore seperti hasil scraping.

Contoh:
    python scripts/import_owner_reviews.py --input path/ke/reviews.json --cabang cabang2
    python scripts/import_owner_reviews.py --input path/ke/folder_takeout --cabang cabang1
Lalu jalankan: python scripts/process_reviews.py
"""

import argparse
import csv
import sys
from collections import Counter
from datetime import datetime
from pathlib import Path

import _bootstrap  # noqa: F401

from sumping_ai.config import get_settings
from sumping_ai.reviews.gmaps_parser import OUTPUT_COLUMNS
from sumping_ai.reviews.owner_export import load_owner_export, parse_owner_reviews


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--input", required=True, help="file JSON atau folder ekspor")
    parser.add_argument("--cabang", required=True, choices=["cabang2", "cabang1"])
    parser.add_argument("--out", help="bawaan: data/reviews/raw/pemilik_<cabang>_<YYYYMMDD>.csv")
    args = parser.parse_args()
    source = Path(args.input)
    if not source.exists():
        print(f"Tidak ditemukan: {source}", file=sys.stderr)
        return 1
    rows = parse_owner_reviews(load_owner_export(source), cabang=args.cabang, retrieved_at=datetime.now().astimezone())
    out = Path(args.out) if args.out else (get_settings().reviews_dir / "raw" /
                                           f"pemilik_{args.cabang}_{datetime.now():%Y%m%d}.csv")
    out.parent.mkdir(parents=True, exist_ok=True)
    with open(out, "w", encoding="utf-8-sig", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=OUTPUT_COLUMNS)
        writer.writeheader()
        writer.writerows(rows)
    ratings = Counter(r["rating"] for r in rows)
    with_text = sum(1 for r in rows if r["teks_ulasan"].strip())
    print(f"Ulasan diimpor : {len(rows)} (berisi teks: {with_text})")
    print("Distribusi     : " + ", ".join(f"{s}*={ratings.get(s, 0)}" for s in (5, 4, 3, 2, 1)))
    print(f"File           : {out}")
    return 0 if rows else 1


if __name__ == "__main__":
    sys.exit(main())
