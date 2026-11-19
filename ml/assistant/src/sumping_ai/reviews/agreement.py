"""Kesepakatan antarpelabel (Cohen's kappa) pada baris overlap."""

from __future__ import annotations

from collections import Counter
from typing import Optional, Sequence

import pandas as pd

from .sampling import LABEL_COLUMNS, normalize_labels


def cohen_kappa(a: Sequence, b: Sequence) -> Optional[float]:
    """Cohen's kappa untuk dua pelabel. None bila tidak terdefinisi (data kosong, atau kedua pelabel
    hanya memakai satu kelas yang sama sehingga kesepakatan harapan = 1)."""
    if len(a) != len(b):
        raise ValueError("panjang label kedua pelabel berbeda")
    n = len(a)
    if n == 0:
        return None
    observed = sum(x == y for x, y in zip(a, b)) / n
    count_a, count_b = Counter(a), Counter(b)
    expected = sum(count_a[k] * count_b.get(k, 0) for k in count_a) / (n * n)
    if expected >= 1.0:
        return None
    return (observed - expected) / (1.0 - expected)


def interpret_kappa(kappa: Optional[float]) -> str:
    """Skala Landis & Koch (1977)."""
    if kappa is None:
        return "tidak terdefinisi (hanya satu kelas)"
    if kappa < 0:
        return "lebih buruk dari kebetulan"
    for limit, label in ((0.20, "sangat lemah"), (0.40, "lemah"), (0.60, "sedang"), (0.80, "kuat")):
        if kappa <= limit:
            return label
    return "sangat kuat"


def compute_agreement(roy: pd.DataFrame, daffa: pd.DataFrame) -> dict:
    """Kappa dan persen kesepakatan per label pada review_id yang ada di kedua file dan sudah terisi."""
    a = normalize_labels(roy).set_index("review_id")
    b = normalize_labels(daffa).set_index("review_id")
    common = sorted(set(a.index) & set(b.index))
    per_label, disagreements = {}, []
    for column in LABEL_COLUMNS:
        pairs = [(a.at[i, column], b.at[i, column]) for i in common]
        filled = [(x, y) for x, y in pairs if pd.notna(x) and pd.notna(y) and x != "" and y != ""]
        xs, ys = [p[0] for p in filled], [p[1] for p in filled]
        kappa = cohen_kappa(xs, ys)
        per_label[column] = {
            "n": len(filled),
            "agreement": round(sum(x == y for x, y in filled) / len(filled), 4) if filled else None,
            "kappa": None if kappa is None else round(kappa, 4),
            "interpretasi": interpret_kappa(kappa) if filled else "belum diisi",
        }
    for review_id in common:
        differing = [c for c in LABEL_COLUMNS if pd.notna(a.at[review_id, c]) and pd.notna(b.at[review_id, c])
                     and a.at[review_id, c] != b.at[review_id, c]]
        if differing:
            row = {"review_id": review_id, "teks_ulasan": a.at[review_id, "teks_ulasan"], "kolom_berbeda": ";".join(differing)}
            for column in LABEL_COLUMNS:
                row[f"{column}_roy"], row[f"{column}_daffa"] = a.at[review_id, column], b.at[review_id, column]
                row[column] = ""  # diisi saat diskusi -> disalin ke overlap_resolved.csv
            disagreements.append(row)
    return {"n_overlap": len(common), "per_label": per_label, "n_disagreement_rows": len(disagreements),
            "disagreements": pd.DataFrame(disagreements)}


def render_agreement_report(result: dict, title_note: str = "") -> str:
    lines = ["# Kesepakatan antarpelabel (Cohen's kappa)", ""]
    if title_note:
        lines += [f"> {title_note}", ""]
    lines += [f"- Baris overlap (dilabeli Roy dan Daffa): {result['n_overlap']}",
              f"- Baris dengan minimal satu label berbeda: {result['n_disagreement_rows']}", "",
              "| Label | n terisi | Persen sepakat | Cohen's kappa | Interpretasi |", "| --- | --- | --- | --- | --- |"]
    for column, row in result["per_label"].items():
        agreement = "-" if row["agreement"] is None else f"{row['agreement'] * 100:.1f}%"
        kappa = "-" if row["kappa"] is None else f"{row['kappa']:.3f}"
        lines.append(f"| {column} | {row['n']} | {agreement} | {kappa} | {row['interpretasi']} |")
    lines += ["", "Interpretasi memakai skala Landis & Koch (1977): <=0,20 sangat lemah; 0,21-0,40 lemah; 0,41-0,60 "
              "sedang; 0,61-0,80 kuat; >0,80 sangat kuat.", "",
              "Tindak lanjut: bila kappa suatu label < 0,60, perjelas pedoman label untuk label itu dan diskusikan baris "
              "yang berbeda. Baris berbeda tersimpan di `labeling/overlap_disagreements.csv`; isi kolom label final "
              "lalu simpan sebagai `labeling/overlap_resolved.csv` sebelum menjalankan `lock_test_set.py`."]
    return "\n".join(lines) + "\n"
