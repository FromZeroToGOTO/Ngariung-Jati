"""Membuat ml/service/data/survei/contoh_fewshot.json: 12 contoh berlabel (4 per sentimen) untuk prompt LLM.

Cara pemilihan sama dengan notebook (ulasan asli data latih di luar validasi, <=45 kata, seed 7), sehingga
sama dengan 12 contoh pada uji Colab (c1_0882, c1_0844, ...). Tidak memakai data uji.
"""
import json
from pathlib import Path

import pandas as pd
from sklearn.model_selection import train_test_split

R = Path(__file__).resolve().parents[1]
KAT = ["rasa_makanan", "waktu_tunggu", "pelayanan", "harga", "suasana_tempat", "fasilitas_kebersihan",
       "lokasi_akses", "lainnya"]
L = pd.read_excel(R / "data" / "dataset_uji_latih_v4.xlsx", sheet_name="Data_Latih")
asli = L.index[L.sumber == "asli"]
_, iv = train_test_split(asli, test_size=0.2, stratify=L.loc[asli, "label_3kelas"], random_state=42)
T = L.drop(iv).reset_index(drop=True)
pool = T[(T.sumber == "asli") & (T.teks_ulasan.astype(str).str.strip().str.split().str.len() <= 45)]
C = pd.concat([pool[pool.label_3kelas == s].sample(4, random_state=7) for s in ["positif", "negatif", "campuran"]])
C = C.sample(frac=1, random_state=7)
out = [{"id": r.id, "komentar": str(r.teks_ulasan).strip(), "sentimen": r.label_3kelas,
        "kategori": [k for k in KAT if r[f"kat_{k}"] == 1], "keyakinan": r.keyakinan} for _, r in C.iterrows()]
dest = R.parents[1] / "ml" / "service" / "data" / "survei" / "contoh_fewshot.json"
dest.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
print(len(out), [o["id"] for o in out])
