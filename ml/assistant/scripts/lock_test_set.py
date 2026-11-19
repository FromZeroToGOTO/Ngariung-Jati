"""Gabungkan label final menjadi set uji dan kunci dengan hash SHA-256.

Contoh:
    python scripts/lock_test_set.py                    # -> labeling/test_set_locked.csv + test_set.lock
    python scripts/lock_test_set.py --verify           # cek bahwa set uji belum berubah sejak dikunci
    python scripts/lock_test_set.py --tie-break roy    # baris overlap yang berbeda memakai label Roy

Baris overlap yang berbeda antarpelabel harus diselesaikan dulu: salin labeling/overlap_disagreements.csv
menjadi labeling/overlap_resolved.csv, isi kolom label final (sentimen, kat_*), lalu jalankan skrip ini.
Setelah dikunci, set uji tidak boleh diubah; eksperimen klasifikasi memverifikasi hash sebelum berjalan.
"""

import argparse
import sys

import pandas as pd

import _bootstrap  # noqa: F401
from _reviews_cli import add_dir_args, resolve_dirs

from sumping_ai.reviews.sampling import LockError, merge_labels, verify_lock, write_lock


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    add_dir_args(parser)
    parser.add_argument("--verify", action="store_true", help="hanya verifikasi hash")
    parser.add_argument("--tie-break", choices=["roy", "daffa"], help="pemenang bila label overlap berbeda dan belum diselesaikan")
    parser.add_argument("--force", action="store_true", help="kunci ulang walau sudah terkunci (hindari setelah eksperimen dimulai)")
    args = parser.parse_args()
    dirs = resolve_dirs(args)
    test_path, lock_path = dirs.labeling / "test_set_locked.csv", dirs.labeling / "test_set.lock"

    if args.verify:
        try:
            lock = verify_lock(test_path, lock_path)
        except (LockError, FileNotFoundError) as exc:
            print(f"GAGAL: {exc}", file=sys.stderr)
            return 1
        print(f"OK: {lock['n_rows']} baris, sha256 {lock['sha256']}, dikunci {lock['locked_at']}")
        return 0

    if lock_path.exists() and not args.force:
        print("Set uji sudah dikunci. Pakai --verify untuk memeriksa, atau --force untuk mengunci ulang.", file=sys.stderr)
        return 3
    read = lambda name: pd.read_csv(dirs.labeling / name, dtype=str, keep_default_na=False, encoding="utf-8-sig")  # noqa: E731
    try:
        roy, daffa = read("label_roy.csv"), read("label_daffa.csv")
        clean = pd.read_csv(dirs.processed / "reviews_clean.csv", keep_default_na=False, encoding="utf-8-sig")
    except FileNotFoundError as exc:
        print(f"File tidak ditemukan: {exc.filename}", file=sys.stderr)
        return 1
    resolved = read("overlap_resolved.csv") if (dirs.labeling / "overlap_resolved.csv").exists() else None
    try:
        merged = merge_labels(roy, daffa, clean, resolved=resolved, tie_break=args.tie_break)
    except ValueError as exc:
        print(f"Belum bisa dikunci.\n{exc}", file=sys.stderr)
        return 1

    merged.to_csv(test_path, index=False, encoding="utf-8-sig")
    lock = write_lock(test_path, lock_path, note=dirs.note or "Set uji klasifikasi survei; dikunci sebelum eksperimen.")
    print(f"Set uji terkunci: {test_path} ({lock['n_rows']} baris)")
    print(f"sha256: {lock['sha256']}\nKunci : {lock_path}")
    print("Sentimen: " + ", ".join(f"{k}={v}" for k, v in merged["sentimen"].value_counts().items()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
