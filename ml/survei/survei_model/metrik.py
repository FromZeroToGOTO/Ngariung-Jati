"""Metrik evaluasi: akurasi + macro-F1 untuk sentimen, F1 per kategori untuk kategori (sesuai Project Plan)."""
from __future__ import annotations

import numpy as np
from sklearn.metrics import accuracy_score, f1_score, precision_recall_fscore_support

from .data import KATEGORI


def sentimen(y_benar, y_pred, label) -> dict:
    p, r, f, n = precision_recall_fscore_support(y_benar, y_pred, labels=label, zero_division=0)
    return {
        "akurasi": round(accuracy_score(y_benar, y_pred), 3),
        "macro_f1": round(f1_score(y_benar, y_pred, labels=label, average="macro", zero_division=0), 3),
        "per_kelas": {lab: {"presisi": round(p[i], 3), "recall": round(r[i], 3), "f1": round(f[i], 3), "jumlah": int(n[i])}
                      for i, lab in enumerate(label)},
    }


def kategori(Y_benar: np.ndarray, Y_pred: np.ndarray) -> dict:
    Y_benar, Y_pred = np.asarray(Y_benar), np.asarray(Y_pred)
    p, r, f, n = precision_recall_fscore_support(Y_benar, Y_pred, zero_division=0)
    return {
        "macro_f1": round(f1_score(Y_benar, Y_pred, average="macro", zero_division=0), 3),
        "micro_f1": round(f1_score(Y_benar, Y_pred, average="micro", zero_division=0), 3),
        "himpunan_persis_sama": round(float((Y_benar == Y_pred).all(axis=1).mean()), 3),
        "per_kategori": {k: {"presisi": round(p[i], 3), "recall": round(r[i], 3), "f1": round(f[i], 3), "jumlah": int(n[i])}
                         for i, k in enumerate(KATEGORI)},
    }
