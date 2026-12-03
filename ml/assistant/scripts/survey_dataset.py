"""Dataset klasifikasi survei (Daffa): validasi, kunci hash set uji, dan pemeriksaan dua pelabel.

Butuh file `ml/survei/data/dataset_uji_latih_v4.xlsx` (di luar repo karena berisi teks ulasan asli; v4 dibuat dari v3
dengan `ml/survei/scripts/perbaiki_label_v4.py`) dan paket `openpyxl` (`pip install openpyxl`).

Contoh (dari folder ml/assistant):
    python scripts/survey_dataset.py validasi        # -> reports/survey_dataset_validation.md
    python scripts/survey_dataset.py kunci           # -> ../survei/data/test_set_locked.csv + data/reviews/labeling/survey_test_set.lock
    python scripts/survey_dataset.py kunci --verify  # cek set uji belum berubah sejak dikunci
    python scripts/survey_dataset.py siapkan-label   # -> ../survei/data/label_pelabel_kedua.xlsx (50 ulasan, tanpa label & rating)
    python scripts/survey_dataset.py kappa           # setelah lembar label diisi -> reports/survey_label_agreement.md

Laporan dan file kunci hanya berisi id dan angka sehingga boleh di-commit. File yang berisi teks ulasan ditulis ke
`ml/survei/data/` (di-gitignore).
"""

import argparse
import hashlib
import json
import sys
from pathlib import Path

import pandas as pd

import _bootstrap  # noqa: F401

from sumping_ai.reviews.sampling import LockError, verify_lock, write_lock
from sumping_ai.reviews.survey_dataset import (CATEGORY_COLUMNS, LABEL_SHEET_COLUMNS, SHEETS, blank_label_sheet,
                                               canonical_test_csv, choose_overlap, label_sheet_problems,
                                               overlap_manifest, render_agreement_report, render_validation_report,
                                               survey_agreement, validate_dataset)

ROOT = Path(__file__).resolve().parents[1]
SURVEI_DATA = ROOT.parent / "survei" / "data"
DEFAULT_XLSX = SURVEI_DATA / "dataset_uji_latih_v4.xlsx"
LABELING = ROOT / "data" / "reviews" / "labeling"
LOCK_PATH = LABELING / "survey_test_set.lock"
OVERLAP_PATH = LABELING / "survey_overlap.json"
TEST_CSV = SURVEI_DATA / "test_set_locked.csv"
LABEL_XLSX = SURVEI_DATA / "label_pelabel_kedua.xlsx"
DIFF_CSV = SURVEI_DATA / "overlap_beda.csv"
VALIDATION_REPORT = ROOT / "reports" / "survey_dataset_validation.md"
AGREEMENT_REPORT = ROOT / "reports" / "survey_label_agreement.md"

SENTIMENT_GUIDE = [
    ["Kolom", "Isi"],
    ["label_3kelas", "positif = isinya pujian; negatif = keluhan atau kekecewaan; campuran = ada kekecewaan nyata DAN "
                     "pujian nyata dalam satu ulasan."],
    ["", "Keluhan yang langsung 'ditebus' ('antri lama tapi terbayar') = positif."],
    ["", "Informasi tanpa nada kecewa (tempat penuh saat weekend, menu habis karena datang sore, rasa dominan manis "
         "yang tidak dikeluhkan) bukan keluhan."],
    ["", "Keluhan jelas tanpa pujian nyata ('lumayan lah' tidak dihitung pujian) = negatif."],
    ["label", "positif/negatif. Bila label_3kelas positif atau negatif, isi sama. Bila campuran, pilih kesan yang "
              "lebih dominan."],
    ["kat_*", "1 bila topik itu disebut (pujian, keluhan, atau netral), 0 bila tidak. Minimal satu bernilai 1. "
              "Ulasan tanpa topik jelas = kat_lainnya. Definisi tiap kategori di bawah."],
    ["catatan", "Opsional: ragu, alasan, atau nama orang yang masih terlihat di teks."],
    ["", ""],
    ["PENTING", "Isi sendiri tanpa membuka dataset, label pelabel lain, atau rating bintang. Tujuannya mengukur "
                "kesepakatan dua pelabel yang bekerja mandiri."],
]


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def rel(path: Path) -> str:
    try:
        return path.resolve().relative_to(ROOT.parent.parent).as_posix()
    except ValueError:
        return str(path)


def load_sheets(xlsx: Path) -> dict[str, pd.DataFrame]:
    if not xlsx.exists():
        raise SystemExit(f"File dataset tidak ada: {xlsx}. Minta ke Daffa lalu simpan di {SURVEI_DATA} "
                         "(v4 dibuat dari v3 dengan ml/survei/scripts/perbaiki_label_v4.py).")
    try:
        raw = pd.read_excel(xlsx, sheet_name=None)
    except ImportError as exc:
        raise SystemExit(f"{exc}\nPasang dulu: pip install openpyxl") from exc
    missing = [name for name in SHEETS.values() if name not in raw]
    if missing:
        raise SystemExit(f"Sheet tidak ditemukan di {xlsx.name}: {', '.join(missing)}")
    sheets = {key: raw[name] for key, name in SHEETS.items()}
    sheets["_kamus"] = raw.get("Kamus_Kategori")
    return sheets


def cmd_validasi(args) -> int:
    sheets = load_sheets(args.xlsx)
    result = validate_dataset({k: v for k, v in sheets.items() if not k.startswith("_")})
    VALIDATION_REPORT.write_text(render_validation_report(result, source=rel(args.xlsx),
                                                          source_sha256=sha256_file(args.xlsx)), encoding="utf-8")
    for c in result["checks"]:
        if c["jumlah"]:
            flag = "GAGAL" if c["wajib_nol"] else "cek"
            print(f"[{flag}] {c['nama']}: {c['jumlah']}")
    print(f"{'LOLOS' if result['lolos'] else 'GAGAL'} -> {rel(VALIDATION_REPORT)}")
    return 0 if result["lolos"] else 1


def cmd_kunci(args) -> int:
    if args.verify:
        try:
            lock = verify_lock(TEST_CSV, LOCK_PATH)
        except (LockError, FileNotFoundError) as exc:
            print(f"GAGAL: {exc}", file=sys.stderr)
            return 1
        sheets = load_sheets(args.xlsx)
        if canonical_test_csv(sheets["uji"]) != TEST_CSV.read_bytes():
            print(f"GAGAL: Data_Uji di {args.xlsx.name} berbeda dari set uji yang dikunci", file=sys.stderr)
            return 1
        print(f"OK: {lock['n_rows']} baris, sha256 {lock['sha256']}, dikunci {lock['locked_at']}; "
              f"Data_Uji di {args.xlsx.name} sama")
        return 0
    if LOCK_PATH.exists() and not args.force:
        print(f"Sudah dikunci ({rel(LOCK_PATH)}). Pakai --verify untuk mengecek, atau --force bila memang harus "
              "dikunci ulang (catat alasannya).", file=sys.stderr)
        return 1
    sheets = load_sheets(args.xlsx)
    TEST_CSV.write_bytes(canonical_test_csv(sheets["uji"]))
    lock = write_lock(TEST_CSV, LOCK_PATH, note=(
        f"Data_Uji dari {args.xlsx.name} (sha256 file {sha256_file(args.xlsx)[:16]}…). CSV berisi teks ulasan asli, "
        f"disimpan di {rel(TEST_CSV)} (tidak di-commit); buat ulang dari xlsx yang sama untuk memverifikasi. "
        + (args.note or "")).strip())
    print(f"Dikunci: {lock['n_rows']} baris, sha256 {lock['sha256']} -> {rel(LOCK_PATH)}")
    return 0


def _write_label_xlsx(sheet: pd.DataFrame, kamus: pd.DataFrame | None, path: Path) -> None:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font
    from openpyxl.worksheet.datavalidation import DataValidation

    wb = Workbook()
    ws = wb.active
    ws.title = "Label"
    ws.append(LABEL_SHEET_COLUMNS)
    for row in sheet.itertuples(index=False):
        ws.append(list(row))
    n = len(sheet) + 1
    for column, options in (("label_3kelas", "positif,negatif,campuran"), ("label", "positif,negatif")):
        letter = ws.cell(1, LABEL_SHEET_COLUMNS.index(column) + 1).column_letter
        dv = DataValidation(type="list", formula1=f'"{options}"', allow_blank=True)
        dv.add(f"{letter}2:{letter}{n}")
        ws.add_data_validation(dv)
    first = ws.cell(1, LABEL_SHEET_COLUMNS.index(CATEGORY_COLUMNS[0]) + 1).column_letter
    last = ws.cell(1, LABEL_SHEET_COLUMNS.index(CATEGORY_COLUMNS[-1]) + 1).column_letter
    dv = DataValidation(type="list", formula1='"0,1"', allow_blank=True)
    dv.add(f"{first}2:{last}{n}")
    ws.add_data_validation(dv)
    ws.column_dimensions["A"].width = 10
    ws.column_dimensions["B"].width = 80
    for cell in ws["B"]:
        cell.alignment = Alignment(wrap_text=True, vertical="top")
    for cell in ws[1]:
        cell.font = Font(bold=True)
    ws.freeze_panes = "C2"

    guide = wb.create_sheet("Panduan")
    for row in SENTIMENT_GUIDE:
        guide.append(row)
    if kamus is not None:
        guide.append([])
        guide.append(["Definisi kategori (sheet Kamus_Kategori dataset)"])
        for row in kamus.itertuples(index=False):
            values = ["" if pd.isna(v) else v for v in row]
            if str(values[0]).startswith("Akurasi"):
                break
            guide.append(values)
    guide.column_dimensions["A"].width = 26
    guide.column_dimensions["B"].width = 110
    wb.save(path)


def cmd_siapkan_label(args) -> int:
    if LABEL_XLSX.exists() and not args.force:
        print(f"{rel(LABEL_XLSX)} sudah ada (mungkin sudah diisi). Pakai --force untuk menimpa.", file=sys.stderr)
        return 1
    sheets = load_sheets(args.xlsx)
    ids = choose_overlap(sheets["uji"], n=args.n, seed=args.seed)
    _write_label_xlsx(blank_label_sheet(sheets["uji"], ids), sheets["_kamus"], LABEL_XLSX)
    OVERLAP_PATH.write_text(json.dumps(overlap_manifest(ids, seed=args.seed, source_sha256=sha256_file(args.xlsx)),
                                       ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"{len(ids)} ulasan -> {rel(LABEL_XLSX)} (isi sheet Label; aturan di sheet Panduan). "
          f"Daftar id -> {rel(OVERLAP_PATH)}")
    return 0


def cmd_kappa(args) -> int:
    if not OVERLAP_PATH.exists():
        print("Belum ada daftar overlap. Jalankan siapkan-label dulu.", file=sys.stderr)
        return 1
    ids = json.loads(OVERLAP_PATH.read_text(encoding="utf-8"))["id"]
    path = args.label
    try:
        filled = pd.read_excel(path, sheet_name="Label") if path.suffix == ".xlsx" else pd.read_csv(path)
    except ImportError as exc:
        raise SystemExit(f"{exc}\nPasang dulu: pip install openpyxl") from exc
    problems = label_sheet_problems(filled, ids)
    if problems:
        print("Lembar label belum lengkap:\n- " + "\n- ".join(problems), file=sys.stderr)
        return 1
    sheets = load_sheets(args.xlsx)
    result = survey_agreement(filled, sheets["uji"][sheets["uji"]["id"].isin(ids)])
    AGREEMENT_REPORT.write_text(render_agreement_report(
        result, first=args.pelabel_pertama, second=args.pelabel_kedua,
        overlap_note=f"Sampel: {len(ids)} ulasan data uji, acak bertingkat (sentimen × cabang), daftar id di "
                     f"`{rel(OVERLAP_PATH)}`."), encoding="utf-8")
    if result["beda"]:
        texts = sheets["uji"].set_index("id")["teks_ulasan"]
        diff = pd.DataFrame(result["beda"])
        diff["teks_ulasan"] = diff["id"].map(texts)
        diff.to_csv(DIFF_CSV, index=False, encoding="utf-8-sig")
    for column, r in result["per_label"].items():
        print(f"{column:28s} {r['sepakat']}/{r['n']}  kappa {r['kappa']}  ({r['interpretasi']})")
    print(f"-> {rel(AGREEMENT_REPORT)}" + (f"; perbedaan beserta teks -> {rel(DIFF_CSV)}" if result["beda"] else ""))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--xlsx", type=Path, default=DEFAULT_XLSX, help="file dataset (bawaan: %(default)s)")
    sub = parser.add_subparsers(dest="perintah", required=True)
    sub.add_parser("validasi", help="pemeriksaan data + laporan")
    p = sub.add_parser("kunci", help="kunci set uji dengan hash SHA-256")
    p.add_argument("--verify", action="store_true")
    p.add_argument("--force", action="store_true")
    p.add_argument("--note", default="")
    p = sub.add_parser("siapkan-label", help="lembar label kosong untuk pelabel kedua")
    p.add_argument("--n", type=int, default=50)
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--force", action="store_true")
    p = sub.add_parser("kappa", help="hitung kesepakatan setelah lembar label diisi")
    p.add_argument("--label", type=Path, default=LABEL_XLSX)
    p.add_argument("--pelabel-pertama", default="Daffa")
    p.add_argument("--pelabel-kedua", default="Roy")
    args = parser.parse_args()
    return {"validasi": cmd_validasi, "kunci": cmd_kunci, "siapkan-label": cmd_siapkan_label,
            "kappa": cmd_kappa}[args.perintah](args)


if __name__ == "__main__":
    sys.exit(main())
