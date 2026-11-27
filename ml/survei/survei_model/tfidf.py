"""Model TF-IDF + regresi logistik untuk sentimen (2/3 kelas) dan kategori (multi-label).

Kategori versi gabungan: fitur TF-IDF ditambah tanda kata kunci (0/1 per kategori), sehingga model belajar
kapan kata kunci bisa dipercaya dan menangkap topik yang tidak punya kata kunci.
"""
from __future__ import annotations

import numpy as np
from scipy.sparse import csr_matrix, hstack
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import FeatureUnion

from . import kata_kunci
from .data import KATEGORI


def _vektor() -> FeatureUnion:
    return FeatureUnion([
        ("kata", TfidfVectorizer(lowercase=True, ngram_range=(1, 2), min_df=1, sublinear_tf=True)),
        ("huruf", TfidfVectorizer(lowercase=True, analyzer="char_wb", ngram_range=(2, 5), min_df=2, sublinear_tf=True)),
    ])


class Sentimen:
    def __init__(self, C: float = 4.0):
        self.C = C

    def fit(self, teks, y):
        self.vec = _vektor().fit(teks)
        self.clf = LogisticRegression(C=self.C, max_iter=3000, class_weight="balanced").fit(self.vec.transform(teks), y)
        return self

    def predict_proba(self, teks) -> np.ndarray:
        return self.clf.predict_proba(self.vec.transform(teks))

    def predict(self, teks):
        return self.clf.predict(self.vec.transform(teks))

    @property
    def classes_(self):
        return self.clf.classes_


class Kategori:
    """Satu regresi logistik per kategori. pakai_kata_kunci=True -> versi gabungan."""

    def __init__(self, C: float = 4.0, pakai_kata_kunci: bool = False, ambang: float | np.ndarray = 0.5):
        self.C, self.pakai_kata_kunci, self.ambang = C, pakai_kata_kunci, ambang

    def _fitur(self, teks):
        X = self.vec.transform(teks)
        if self.pakai_kata_kunci:
            X = hstack([X, csr_matrix(kata_kunci.matriks(list(teks)) * 3.0)]).tocsr()
        return X

    def fit(self, teks, Y):
        self.vec = _vektor().fit(teks)
        X = self._fitur(teks)
        self.clf = [LogisticRegression(C=self.C, max_iter=3000, class_weight="balanced").fit(X, Y[:, j])
                    for j in range(len(KATEGORI))]
        return self

    def predict_proba(self, teks) -> np.ndarray:
        X = self._fitur(teks)
        return np.column_stack([c.predict_proba(X)[:, 1] for c in self.clf])

    def predict(self, teks) -> np.ndarray:
        return keputusan(self.predict_proba(teks), self.ambang)


def keputusan(P: np.ndarray, ambang) -> np.ndarray:
    """Probabilitas -> 0/1. Minimal satu kategori: bila tidak ada yang lolos, ambil yang tertinggi."""
    Y = (P >= ambang).astype(int)
    kosong = Y.sum(axis=1) == 0
    Y[kosong, P[kosong].argmax(axis=1)] = 1
    return Y
