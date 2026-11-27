"""Uji nyata: jalankan kode produksi (ml/service/app/survei_llm.py) dengan LLM sungguhan pada data berlabel.

Dijalankan dari folder ml/service dengan venv layanan, setelah ml/service/.env berisi:
    LLM_PROVIDER=groq
    GROQ_API_KEY=...            (key Groq)
    LLM_RPM=20                  (opsional: batasi permintaan per menit agar tidak kena 429)

    python ..\\survei\\scripts\\coba_groq.py                # validasi_baru.csv (56 ulasan, +-8 menit)
    python ..\\survei\\scripts\\coba_groq.py --uji           # + 210 data uji (+-30 menit)

Hasil diambil dari cache disk bila komentar sama sudah pernah dianalisis, jadi mengulang tidak memakai kuota lagi.
"""
from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
from dotenv import load_dotenv

AKAR = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(AKAR / "service"))
sys.path.insert(0, str(AKAR / "survei"))
load_dotenv(AKAR / "service" / ".env")

from sklearn.metrics import f1_score, precision_recall_fscore_support  # noqa: E402

from app import survei_llm  # noqa: E402
from survei_model.data import KATEGORI, KOLOM_KAT, muat  # noqa: E402


def jalankan(D: pd.DataFrame, nama: str):
    klien = survei_llm.klien_llm()
    hasil, gagal, t0 = [], [], time.time()
    for i, r in D.reset_index(drop=True).iterrows():
        try:
            s, k, skor, versi = survei_llm.analisis_llm(klien, r.teks)
            hasil.append((s, k))
        except Exception as e:  # noqa: BLE001 - dilaporkan, tidak menghentikan uji
            hasil.append((None, []))
            gagal.append((r.id, type(e).__name__, str(e)[:120]))
        if (i + 1) % 10 == 0:
            print(f"  {nama}: {i + 1}/{len(D)}", flush=True)
    s3 = np.array([h[0] or "gagal" for h in hasil])
    M = np.zeros((len(D), len(KATEGORI)), dtype=int)
    for i, (_, ks) in enumerate(hasil):
        for k in ks:
            M[i, KATEGORI.index(k)] = 1
    return s3, M, gagal, time.time() - t0, klien


def lapor(D: pd.DataFrame, nama: str):
    s3, M, gagal, detik, klien = jalankan(D, nama)
    Y = D[KOLOM_KAT].values
    p, r, f, n = precision_recall_fscore_support(Y, M, zero_division=0)
    print(f"\n=== {nama} ({len(D)} ulasan, {detik:.0f} detik, gagal: {len(gagal)})")
    print(f"sentimen 3 kelas: akurasi {(s3 == D.label3.values).mean():.3f}")
    print(pd.crosstab(D.label3.rename("label"), pd.Series(s3, name="tebakan")).to_string())
    print(f"kategori: macro-F1 {f1_score(Y, M, average='macro', zero_division=0):.3f} | micro-F1 "
          f"{f1_score(Y, M, average='micro', zero_division=0):.3f} | daftar persis sama {(Y == M).all(1).mean():.3f}")
    print(pd.DataFrame({"F1": f.round(2), "tertangkap": r.round(2), "tepat": p.round(2), "jumlah": n}, index=KATEGORI).to_string())
    u = klien.usage
    print(f"token: {getattr(u, 'input_tokens', '?')} masuk, {getattr(u, 'output_tokens', '?')} keluar")
    for g in gagal[:10]:
        print("GAGAL", g)
    for i in range(len(D)):
        lab = {k for j, k in enumerate(KATEGORI) if Y[i, j]}
        pr = {k for j, k in enumerate(KATEGORI) if M[i, j]}
        if lab != pr or s3[i] != D.label3.iloc[i]:
            print(f"- {D.id.iloc[i]} | label {D.label3.iloc[i]} {sorted(lab)} | llm {s3[i]} {sorted(pr)} | {D.teks.iloc[i][:110]}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--uji", action="store_true"); a = ap.parse_args()
    if not survei_llm.mode_llm_aktif():
        sys.exit("LLM_PROVIDER masih mock. Isi LLM_PROVIDER=groq dan GROQ_API_KEY di ml/service/.env")
    B = pd.read_csv(AKAR / "survei" / "data" / "validasi_baru.csv").rename(
        columns={"label_3kelas": "label3", "teks_ulasan": "teks"})
    B["id"] = B["id"].astype(str)
    print("Pembanding (Colab, prompt baru): validasi baru sentimen 0.946, kategori macro-F1 0.921; data uji 0.948 / 0.847")
    lapor(B, "validasi baru")
    if a.uji:
        lapor(muat("uji"), "data uji")
