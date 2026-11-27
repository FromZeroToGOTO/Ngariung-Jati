"""Bandingkan semua model di data uji (210 ulasan asli): TF-IDF, IndoBERT, LLM few-shot, kata kunci, gabungan.

Masukan: reports/hasil_tfidf.json + prediksi_tfidf_asli_sintetis.csv (dari eval_tfidf.py) dan
hasil_colab.zip dari notebook (prediksi_indobert.csv, prediksi_llm.csv, val_ids.csv, info_*.json).

Semua pilihan (epoch IndoBERT, ambang, cara gabungan per kategori) diambil dari data VALIDASI
(20% ulasan asli data latih, sama dengan di notebook). Data uji hanya untuk penilaian akhir.

    python scripts/eval_semua.py --colab path/ke/hasil_colab.zip
"""
from __future__ import annotations

import argparse
import io
import json
import sys
import zipfile
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import f1_score

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from survei_model import kata_kunci, metrik  # noqa: E402
from survei_model.data import KATEGORI, KOLOM_KAT, SENTIMEN_2, SENTIMEN_3, muat  # noqa: E402

REP = Path(__file__).resolve().parents[1] / "reports"
AMBANG = np.round(np.arange(0.2, 0.81, 0.05), 2)


def baca_zip(path):
    z = zipfile.ZipFile(path)
    csv = lambda n: pd.read_csv(io.BytesIO(z.read(n)))  # noqa: E731
    js = lambda n: json.loads(z.read(n)) if n in z.namelist() else {}  # noqa: E731
    return csv("prediksi_indobert.csv"), csv("prediksi_llm.csv"), csv("val_ids.csv"), js("info_indobert.json"), js("info_llm.json")


def pilih_gabungan(Yv, Mv, Kv):
    """Per kategori pilih sumber terbaik di validasi: model, kata kunci, salah satu (OR), atau keduanya (AND)."""
    cara = []
    for j in range(len(KATEGORI)):
        calon = {"model": Mv[:, j], "kata_kunci": Kv[:, j], "atau": Mv[:, j] | Kv[:, j], "dan": Mv[:, j] & Kv[:, j]}
        cara.append(max(calon, key=lambda c: (f1_score(Yv[:, j], calon[c], zero_division=0), c == "model")))
    return cara


def terapkan(cara, M, K):
    Y = np.column_stack([{"model": M[:, j], "kata_kunci": K[:, j], "atau": M[:, j] | K[:, j],
                          "dan": M[:, j] & K[:, j]}[c] for j, c in enumerate(cara)])
    kosong = Y.sum(1) == 0
    Y[kosong, KATEGORI.index("lainnya")] = 1
    return Y


def indobert(P, V, U):
    hasil = {}
    for tugas, kol, lab in [("sentimen3", "label3", SENTIMEN_3), ("sentimen2", "label2", SENTIMEN_2)]:
        d = P[P.tugas == tugas]
        n = len(lab)
        skor_val = {}
        for ep in sorted(d.epoch.unique()):
            f = []
            for s in sorted(d.seed.unique()):
                x = d[(d.epoch == ep) & (d.seed == s) & (d.split == "val")].set_index("id").loc[V.id]
                f.append(f1_score(V[kol], np.array(lab)[x[[f"p{c}" for c in range(n)]].values.argmax(1)], average="macro"))
            skor_val[int(ep)] = float(np.mean(f))
        ep = max(skor_val, key=skor_val.get)
        per_seed, prob = [], []
        for s in sorted(d.seed.unique()):
            x = d[(d.epoch == ep) & (d.seed == s) & (d.split == "uji")].set_index("id").loc[U.id]
            p = x[[f"p{c}" for c in range(n)]].values
            prob.append(p)
            per_seed.append(metrik.sentimen(U[kol], np.array(lab)[p.argmax(1)], lab))
        pred_ens = np.array(lab)[np.mean(prob, 0).argmax(1)]
        hasil[f"sentimen_{tugas[-1]}kelas"] = {
            "epoch_terpilih": ep, "val_macro_f1_per_epoch": {k: round(v, 3) for k, v in skor_val.items()},
            "macro_f1_rata2_seed": round(float(np.mean([m["macro_f1"] for m in per_seed])), 3),
            "macro_f1_std_seed": round(float(np.std([m["macro_f1"] for m in per_seed])), 3),
            "akurasi_rata2_seed": round(float(np.mean([m["akurasi"] for m in per_seed])), 3),
            "seed_pertama": per_seed[0], "gabungan_3_seed": metrik.sentimen(U[kol], pred_ens, lab),
        }
    # kategori: epoch & ambang per kategori dipilih di validasi, probabilitas dirata-rata 3 seed
    d = P[P.tugas == "kategori"]
    pk = [f"p{c}" for c in range(len(KATEGORI))]
    Yv, Yu = V[KOLOM_KAT].values, U[KOLOM_KAT].values
    terbaik = None
    for ep in sorted(d.epoch.unique()):
        Pv = np.mean([d[(d.epoch == ep) & (d.seed == s) & (d.split == "val")].set_index("id").loc[V.id][pk].values
                      for s in d.seed.unique()], 0)
        amb = np.array([max(AMBANG, key=lambda a: f1_score(Yv[:, j], Pv[:, j] >= a, zero_division=0)) for j in range(8)])
        f = f1_score(Yv, Pv >= amb, average="macro", zero_division=0)
        if terbaik is None or f > terbaik[0]:
            terbaik = (f, int(ep), amb)
    _, ep, amb = terbaik
    rata = lambda split, D: np.mean([d[(d.epoch == ep) & (d.seed == s) & (d.split == split)].set_index("id").loc[D.id][pk].values  # noqa: E731
                                     for s in d.seed.unique()], 0)
    Mv, Mu = (rata("val", V) >= amb).astype(int), (rata("uji", U) >= amb).astype(int)
    Mu_min1 = Mu.copy()
    Mu_min1[Mu_min1.sum(1) == 0, KATEGORI.index("lainnya")] = 1
    hasil["kategori"] = {"epoch_terpilih": ep, "ambang": amb.tolist(), **metrik.kategori(Yu, Mu_min1)}
    return hasil, Mv, Mu


def llm(D, V, U):
    D = D.set_index("id")
    hasil = {}
    gagal = int(D.loc[U.id, "sentimen3"].isna().sum())
    for kol_pred, kol, lab in [("sentimen3", "label3", SENTIMEN_3), ("sentimen2", "label2", SENTIMEN_2)]:
        p = D.loc[U.id, kol_pred].fillna("gagal").str.strip().str.lower().values
        hasil[f"sentimen_{kol_pred[-1]}kelas"] = metrik.sentimen(U[kol], p, lab)

    def mat(ids):
        M = np.zeros((len(ids), len(KATEGORI)), dtype=int)
        for i, s in enumerate(D.loc[ids, "kategori"].fillna("")):
            for k in str(s).split(";"):
                if k.strip() in KATEGORI:
                    M[i, KATEGORI.index(k.strip())] = 1
        return M
    Mv, Mu = mat(V.id), mat(U.id)
    hasil["kategori"] = metrik.kategori(U[KOLOM_KAT].values, Mu)
    hasil["baris_gagal_uji"] = gagal
    return hasil, Mv, Mu


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--colab", required=True)
    a = ap.parse_args()
    Pb, Dl, vid, info_b, info_l = baca_zip(a.colab)
    L, U = muat("latih"), muat("uji")
    V = L.set_index("id").loc[vid.id.astype(str)].reset_index()
    Kv, Ku = kata_kunci.matriks(V.teks.tolist()), kata_kunci.matriks(U.teks.tolist())
    Yv, Yu = V[KOLOM_KAT].values, U[KOLOM_KAT].values

    tf = json.loads((REP / "hasil_tfidf.json").read_text())
    out = {"tfidf": tf["asli_sintetis"], "tfidf_asli_saja": tf["asli_saja"],
           "kata_kunci": {"kategori": metrik.kategori(Yu, Ku)}}
    hb, Mv_b, Mu_b = indobert(Pb, V, U)
    cara_b = pilih_gabungan(Yv, Mv_b, Kv)
    hb["kategori_gabungan"] = {"cara_per_kategori": dict(zip(KATEGORI, cara_b)), **metrik.kategori(Yu, terapkan(cara_b, Mu_b, Ku))}
    hb["info"] = info_b
    out["indobert"] = hb
    hl, Mv_l, Mu_l = llm(Dl, V, U)
    cara_l = pilih_gabungan(Yv, Mv_l, Kv)
    hl["kategori_gabungan"] = {"cara_per_kategori": dict(zip(KATEGORI, cara_l)), **metrik.kategori(Yu, terapkan(cara_l, Mu_l, Ku))}
    lat = info_l.get("latensi_satu_komentar_detik") or []
    hl["info"] = {"model": info_l.get("model"), "contoh_fewshot": info_l.get("contoh_fewshot"),
                  "latensi_satu_komentar_median_detik": float(np.median(lat)) if lat else None,
                  "token_total": int(sum((b.get("token") or 0) for b in info_l.get("per_batch", [])))}
    out["llm"] = hl
    (REP / "hasil_perbandingan.json").write_text(json.dumps(out, indent=2, ensure_ascii=False, default=float))

    def baris(nama, s3, s2, kat, kat_gab):
        return f"| {nama} | {s3} | {s2} | {kat} | {kat_gab} |"
    ib = out["indobert"]
    print("| Model | Sentimen 3 kelas (macro-F1) | Sentimen 2 kelas (macro-F1) | Kategori model saja | Kategori gabungan |")
    print("|---|---|---|---|---|")
    print(baris("TF-IDF (asli+sintetis)", tf["asli_sintetis"]["sentimen_3kelas"]["macro_f1"], tf["asli_sintetis"]["sentimen_2kelas"]["macro_f1"],
                tf["asli_sintetis"]["kategori_tfidf"]["macro_f1"], tf["asli_sintetis"]["kategori_gabungan"]["macro_f1"]))
    print(baris("TF-IDF (asli saja)", tf["asli_saja"]["sentimen_3kelas"]["macro_f1"], tf["asli_saja"]["sentimen_2kelas"]["macro_f1"],
                tf["asli_saja"]["kategori_tfidf"]["macro_f1"], tf["asli_saja"]["kategori_gabungan"]["macro_f1"]))
    print(baris("IndoBERT", f'{ib["sentimen_3kelas"]["macro_f1_rata2_seed"]} ± {ib["sentimen_3kelas"]["macro_f1_std_seed"]}',
                f'{ib["sentimen_2kelas"]["macro_f1_rata2_seed"]} ± {ib["sentimen_2kelas"]["macro_f1_std_seed"]}',
                ib["kategori"]["macro_f1"], ib["kategori_gabungan"]["macro_f1"]))
    print(baris("LLM few-shot", hl["sentimen_3kelas"]["macro_f1"], hl["sentimen_2kelas"]["macro_f1"],
                hl["kategori"]["macro_f1"], hl["kategori_gabungan"]["macro_f1"]))
    print(baris("Kata kunci saja", "-", "-", out["kata_kunci"]["kategori"]["macro_f1"], "-"))


if __name__ == "__main__":
    main()
