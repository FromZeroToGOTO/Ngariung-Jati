"""Bandingkan prompt LLM lama vs baru pada validasi_baru.csv (+ prompt baru pada 210 data uji).

    python scripts/eval_prompt.py --zip path/ke/hasil_prompt.zip

Catatan: validasi_baru hampir semuanya positif (Cadangan_Real = ulasan bintang 4-5), jadi hanya menilai
kesalahan 'positif -> campuran/negatif', kategori, terutama lokasi_akses dan lainnya. Bukan untuk sentimen negatif.
Label validasi_baru adalah USULAN Claude; kolom ragu=1 dilaporkan terpisah.
"""
from __future__ import annotations

import argparse
import io
import sys
import zipfile
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from survei_model import metrik  # noqa: E402
from survei_model.data import KATEGORI, KOLOM_KAT, SENTIMEN_3, muat  # noqa: E402

DATA = Path(__file__).resolve().parents[1] / "data"


def matriks(s: pd.Series) -> np.ndarray:
    M = np.zeros((len(s), len(KATEGORI)), dtype=int)
    for i, v in enumerate(s.fillna("")):
        for k in str(v).split(";"):
            if k.strip() in KATEGORI:
                M[i, KATEGORI.index(k.strip())] = 1
    return M


def nilai(P: pd.DataFrame, D: pd.DataFrame) -> dict:
    P = P.set_index("id").loc[D.id]
    s3 = P.sentimen3.fillna("gagal").str.strip().str.lower().values
    Y, M = D[KOLOM_KAT].values, matriks(P.kategori)
    return {"akurasi_sentimen3": round(float((s3 == D.label3.values).mean()), 3), "pred_s3": s3,
            "kat": metrik.kategori(Y, M), "M": M, "Y": Y}


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--zip", required=True); a = ap.parse_args()
    z = zipfile.ZipFile(a.zip)
    P = pd.read_csv(io.BytesIO(z.read("prediksi_prompt.csv")))
    B = pd.read_csv(DATA / "validasi_baru.csv").rename(columns={"label_3kelas": "label3", "label": "label2", "teks_ulasan": "teks"})
    B["id"] = B["id"].astype(str)
    print(f"== Validasi baru ({len(B)} ulasan, {int(B.ragu.sum())} berlabel ragu)")
    hasil = {n: nilai(P[(P.prompt == n) & (P.split == "baru")], B) for n in ("lama", "baru")}
    for n, h in hasil.items():
        ragu = B.ragu.values == 1
        print(f"prompt {n}: sentimen akurasi {h['akurasi_sentimen3']} | tanpa ragu "
              f"{round(float((h['pred_s3'][~ragu] == B.label3.values[~ragu]).mean()), 3)} | kategori macro-F1 {h['kat']['macro_f1']} "
              f"| micro-F1 {h['kat']['micro_f1']} | daftar persis sama {h['kat']['himpunan_persis_sama']}")
        print("   per kategori F1 (jumlah):", {k: (float(v["f1"]), v["jumlah"]) for k, v in h["kat"]["per_kategori"].items()})
        print("   prediksi sentimen:", pd.Series(h["pred_s3"]).value_counts().to_dict(), "| label:", B.label3.value_counts().to_dict())
    print("\n== Kesalahan prompt baru")
    h = hasil["baru"]
    for i in range(len(B)):
        lab = {k for j, k in enumerate(KATEGORI) if h["Y"][i, j]}; pr = {k for j, k in enumerate(KATEGORI) if h["M"][i, j]}
        if lab != pr or h["pred_s3"][i] != B.label3[i]:
            print(f"{B.id[i]} ragu={B.ragu[i]} | label {B.label3[i]} {sorted(lab)} | llm {h['pred_s3'][i]} {sorted(pr)} | {B.teks[i][:140]}")
    U = muat("uji")
    u = nilai(P[(P.prompt == "baru") & (P.split == "uji")], U)
    sm = metrik.sentimen(U.label3, u["pred_s3"], SENTIMEN_3)
    print(f"\n== 210 data uji, prompt baru (SUDAH dilihat saat menyusun prompt, jangan dianggap bukti murni)")
    print("sentimen 3 kelas akurasi", sm["akurasi"], "macro-F1", sm["macro_f1"], {k: v["f1"] for k, v in sm["per_kelas"].items()})
    print("kategori macro-F1", u["kat"]["macro_f1"], {k: (float(v["f1"]), v["jumlah"]) for k, v in u["kat"]["per_kategori"].items()})


if __name__ == "__main__":
    main()
