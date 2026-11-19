"""Validasi data ulasan bersih -> reports/reviews_validation.md."""

from __future__ import annotations

from typing import Optional

import pandas as pd

from .anonymize import find_identity_patterns
from .clean import CLEAN_COLUMNS, FORBIDDEN_COLUMN_RE, dedup_key, has_content


def _distribution(series: pd.Series) -> dict:
    counts = series.value_counts().sort_index()
    total = max(int(counts.sum()), 1)
    return {str(k): {"n": int(v), "persen": round(100 * int(v) / total, 1)} for k, v in counts.items()}


def validate_reviews(clean: pd.DataFrame, stats: Optional[dict] = None, warnings: Optional[list[str]] = None) -> dict:
    stats = stats or {}
    texts = clean["teks_ulasan"].astype(str) if len(clean) else pd.Series([], dtype=str)
    residual = int(sum(bool(find_identity_patterns(t)) for t in texts))
    remaining_dupes = int(texts.map(dedup_key).duplicated().sum())
    remaining_id_dupes = int(clean["review_id"].duplicated().sum()) if len(clean) else 0
    empty = int(sum(not has_content(t) for t in texts))
    forbidden = [c for c in clean.columns if c not in CLEAN_COLUMNS and FORBIDDEN_COLUMN_RE.search(c)]
    words = clean["jumlah_kata"].astype(int) if len(clean) else pd.Series([], dtype=int)
    checks = {
        "sisa_pola_identitas_di_teks": residual,
        "duplikat_tersisa_teks": remaining_dupes,
        "duplikat_tersisa_review_id": remaining_id_dupes,
        "ulasan_kosong_tersisa": empty,
        "kolom_identitas_pengulas": len(forbidden),
    }
    return {
        "ok": all(v == 0 for v in checks.values()) and len(clean) > 0,
        "jumlah_ulasan": len(clean),
        "checks": checks,
        "kolom_terlarang": forbidden,
        "pembersihan": stats,
        "peringatan": warnings or [],
        "rating": _distribution(clean["rating"]) if len(clean) else {},
        "bahasa": _distribution(clean["bahasa"]) if len(clean) else {},
        "cabang": _distribution(clean["cabang"]) if len(clean) else {},
        "metode": _distribution(clean["metode"]) if len(clean) else {},
        "tidak_relevan": int(clean["tidak_relevan"].astype(bool).sum()) if len(clean) else 0,
        "panjang_kata": ({"min": int(words.min()), "median": float(words.median()), "rata2": round(float(words.mean()), 1),
                          "maks": int(words.max())} if len(clean) else {}),
    }


def _table(title: str, dist: dict) -> list[str]:
    lines = [f"### {title}", "", "| Nilai | Jumlah | Persen |", "| --- | --- | --- |"]
    lines += [f"| {key} | {row['n']} | {row['persen']}% |" for key, row in dist.items()]
    return lines + [""]


def render_validation_report(result: dict, title_note: str = "") -> str:
    lines = ["# Validasi data ulasan Google Maps", ""]
    if title_note:
        lines += [f"> {title_note}", ""]
    if result["jumlah_ulasan"] == 0:
        lines += ["**Belum ada data ulasan.** Jalankan `scripts/scrape_gmaps_reviews.py` (atau isi template manual), "
                  "lalu `scripts/process_reviews.py`.", ""]
        return "\n".join(lines)
    status = "LOLOS" if result["ok"] else "TIDAK LOLOS"
    lines += [f"**Status: {status}**", "", f"- Jumlah ulasan bersih: {result['jumlah_ulasan']}", "",
              "## Pemeriksaan (semua harus 0)", "", "| Pemeriksaan | Hasil | Lolos |", "| --- | --- | --- |"]
    labels = {"sisa_pola_identitas_di_teks": "Sisa pola identitas di teks (nama, nomor HP, email, akun medsos)",
              "duplikat_tersisa_teks": "Duplikat teks yang tersisa",
              "duplikat_tersisa_review_id": "Duplikat review_id yang tersisa",
              "ulasan_kosong_tersisa": "Ulasan kosong yang tersisa",
              "kolom_identitas_pengulas": "Kolom identitas pengulas (nama, foto, profil)"}
    for key, value in result["checks"].items():
        lines.append(f"| {labels[key]} | {value} | {'ya' if value == 0 else 'TIDAK'} |")
    stats = result["pembersihan"]
    if stats:
        lines += ["", "## Hasil pembersihan", "", "| Langkah | Jumlah |", "| --- | --- |",
                  f"| Baris mentah (gabungan semua file) | {stats.get('baris_mentah', '-')} |",
                  f"| Dibuang: rating tidak valid | {stats.get('rating_tidak_valid', '-')} |",
                  f"| Dibuang: ulasan kosong (tanpa teks / hanya emoji) | {stats.get('ulasan_kosong', '-')} |",
                  f"| Dibuang: duplikat (total) | {stats.get('duplikat_terbuang', '-')} |",
                  f"| - review_id sama | {stats.get('duplikat_id', '-')} |",
                  f"| - teks sama setelah normalisasi | {stats.get('duplikat_teks_sama', '-')} |",
                  f"| - teks sangat mirip | {stats.get('duplikat_mirip', '-')} |",
                  f"| Nama orang dianonimkan ([NAMA]) | {stats.get('nama_dianonimkan', '-')} |",
                  f"| Kontak dianonimkan ([KONTAK]) | {stats.get('kontak_dianonimkan', '-')} |",
                  f"| Baris bersih | {stats.get('baris_bersih', '-')} |"]
    lines += ["", f"Ulasan yang ditandai `tidak_relevan` (heuristik; perlu dicek manual): {result['tidak_relevan']}", "",
              "## Distribusi", ""]
    lines += _table("Rating", result["rating"]) + _table("Bahasa", result["bahasa"])
    lines += _table("Cabang", result["cabang"]) + _table("Metode pengumpulan", result["metode"])
    length = result["panjang_kata"]
    lines += ["### Panjang teks (jumlah kata)", "",
              f"min {length['min']}, median {length['median']:.0f}, rata-rata {length['rata2']}, maks {length['maks']}", ""]
    if result["peringatan"]:
        lines += ["## Peringatan saat memuat file", ""] + [f"- {w}" for w in result["peringatan"]] + [""]
    return "\n".join(lines)
