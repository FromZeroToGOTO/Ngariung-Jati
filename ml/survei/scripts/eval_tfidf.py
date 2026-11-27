"""Evaluasi TF-IDF, kata kunci, dan gabungan di data uji (210 ulasan asli).

Pemilihan C dan ambang kategori memakai validasi silang 5 lipat di data LATIH, dinilai pada baris asli saja
(data uji tidak dipakai untuk memilih apa pun). Hasil: reports/hasil_tfidf.json dan prediksi per baris.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import f1_score
from sklearn.model_selection import StratifiedKFold

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from survei_model import kata_kunci, metrik, tfidf  # noqa: E402
from survei_model.data import KATEGORI, KOLOM_KAT, SENTIMEN_2, SENTIMEN_3, muat  # noqa: E402

REP = Path(__file__).resolve().parents[1] / "reports"
SEED = 42
GRID_C = [0.5, 1, 2, 4, 8, 16]


def lipatan(y):
    return list(StratifiedKFold(5, shuffle=True, random_state=SEED).split(np.zeros(len(y)), y))


def pilih_C_sentimen(L, kol, label):
    asli = (L.sumber == "asli").values
    skor = {}
    for C in GRID_C:
        pred = np.empty(len(L), dtype=object)
        for tr, va in lipatan(L[kol]):
            m = tfidf.Sentimen(C).fit(L.teks.iloc[tr], L[kol].iloc[tr])
            pred[va] = m.predict(L.teks.iloc[va])
        skor[C] = f1_score(L[kol][asli], pred[asli], labels=label, average="macro")
    return max(skor, key=skor.get), skor


def oof_kategori(L, C, pakai_kk):
    Y = L[KOLOM_KAT].values
    P = np.zeros(Y.shape)
    for tr, va in lipatan(L["label3"]):
        m = tfidf.Kategori(C, pakai_kk).fit(L.teks.iloc[tr], Y[tr])
        P[va] = m.predict_proba(L.teks.iloc[va])
    return P


def pilih_kategori(L, pakai_kk):
    asli = (L.sumber == "asli").values
    Y = L[KOLOM_KAT].values
    terbaik = None
    for C in GRID_C:
        P = oof_kategori(L, C, pakai_kk)
        # ambang per kategori dipilih di baris asli data latih
        amb = np.array([max(np.arange(0.2, 0.81, 0.05),
                            key=lambda a: f1_score(Y[asli, j], P[asli, j] >= a, zero_division=0))
                        for j in range(len(KATEGORI))])
        f = f1_score(Y[asli], tfidf.keputusan(P[asli], amb), average="macro", zero_division=0)
        if terbaik is None or f > terbaik[0]:
            terbaik = (f, C, amb)
    return terbaik


def jalankan(hanya_asli: bool) -> dict:
    L, U = muat("latih", hanya_asli=hanya_asli), muat("uji")
    hasil, pred = {}, pd.DataFrame({"id": U.id, "label2": U.label2, "label3": U.label3})
    for kol, label in [("label3", SENTIMEN_3), ("label2", SENTIMEN_2)]:
        C, skor_cv = pilih_C_sentimen(L, kol, label)
        m = tfidf.Sentimen(C).fit(L.teks, L[kol])
        p = m.predict(U.teks)
        pred[f"tfidf_{kol}"] = p
        hasil[f"sentimen_{kol[-1]}kelas"] = {"C": C, "cv_latih_macro_f1": {str(k): round(v, 3) for k, v in skor_cv.items()},
                                             **metrik.sentimen(U[kol], p, label)}
    Yu = U[KOLOM_KAT].values
    kk = kata_kunci.matriks(U.teks.tolist())
    hasil["kategori_kata_kunci"] = metrik.kategori(Yu, kk)
    for nama, pakai_kk in [("kategori_tfidf", False), ("kategori_gabungan", True)]:
        f, C, amb = pilih_kategori(L, pakai_kk)
        m = tfidf.Kategori(C, pakai_kk, amb).fit(L.teks, L[KOLOM_KAT].values)
        Yp = m.predict(U.teks)
        for j, k in enumerate(KATEGORI):
            pred[f"{nama}_{k}"] = Yp[:, j]
        hasil[nama] = {"C": C, "ambang": [round(a, 2) for a in amb], "cv_latih_macro_f1": round(f, 3),
                       **metrik.kategori(Yu, Yp)}
    for j, k in enumerate(KATEGORI):
        pred[f"kata_kunci_{k}"] = kk[:, j]
    return hasil, pred


if __name__ == "__main__":
    REP.mkdir(exist_ok=True)
    semua = {}
    for nama, ha in [("asli_sintetis", False), ("asli_saja", True)]:
        h, p = jalankan(ha)
        semua[nama] = h
        p.to_csv(REP / f"prediksi_tfidf_{nama}.csv", index=False)
    (REP / "hasil_tfidf.json").write_text(json.dumps(semua, indent=2, ensure_ascii=False))
    for nama, h in semua.items():
        print(nama, "| sentimen 3k", h["sentimen_3kelas"]["macro_f1"], "| 2k", h["sentimen_2kelas"]["macro_f1"],
              "| kat kk", h["kategori_kata_kunci"]["macro_f1"], "tfidf", h["kategori_tfidf"]["macro_f1"],
              "gab", h["kategori_gabungan"]["macro_f1"])
