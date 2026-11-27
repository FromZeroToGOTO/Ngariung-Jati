"""Membuat data/validasi_baru.csv: ulasan asli dari Cadangan_Real (belum pernah dipakai) + label USULAN Claude.

Label masih perlu diperiksa Daffa (kolom ragu = 1 untuk yang paling meragukan) sebelum dipakai menilai prompt.
Pemilihan (seed 11): 17 ulasan berkata kunci lokasi, 19 ulasan tanpa topik jelas (kandidat 'lainnya'), 20 acak.
"""
from pathlib import Path

import pandas as pd

R = Path(__file__).resolve().parents[1]
# idx: (sentimen3, [kategori], ragu)
RA, WT, PL, HG, ST, FK, LK, LN = ("rasa_makanan", "waktu_tunggu", "pelayanan", "harga", "suasana_tempat",
                                  "fasilitas_kebersihan", "lokasi_akses", "lainnya")
L = {
    "c1_0652": ("positif", [RA, HG, ST, FK, LK], 0), "c1_0207": ("positif", [RA, ST, LK], 0),
    "c1_0300": ("positif", [RA, WT, PL, ST, LK], 0), "c1_0095": ("positif", [RA, PL, ST, FK, LK], 0),
    "c1_0376": ("campuran", [RA, HG, FK, LK], 1), "c1_0655": ("campuran", [RA, WT, LN], 0),
    "c1_0896": ("campuran", [RA, LK], 1), "c1_0191": ("positif", [ST, LK], 0),
    "c2_0138": ("positif", [RA, ST, LK], 1), "c2_0246": ("positif", [RA, ST], 0),
    "c1_0157": ("positif", [PL, ST], 0), "c1_0694": ("positif", [RA, ST], 0),
    "c1_0002": ("campuran", [RA, PL, ST, FK, LK], 1), "c1_0660": ("positif", [RA, ST, LK], 0),
    "c1_0651": ("campuran", [RA, ST, LK], 1), "c1_0725": ("positif", [RA, PL, ST, FK, LK], 0),
    "c1_0832": ("positif", [RA, WT, HG, LK], 0),
    "c1_0800": ("positif", [LN], 0), "c1_0569": ("positif", [LN], 0), "c1_0224": ("positif", [RA, ST], 1),
    "c1_0087": ("positif", [LN], 0), "c1_0519": ("positif", [RA], 0), "c1_1060": ("positif", [LN], 0),
    "c1_1067": ("positif", [LN], 0), "c1_0813": ("positif", [RA], 0), "c1_1027": ("positif", [ST], 1),
    "c1_1169": ("positif", [LN], 0), "c2_0039": ("positif", [LN], 0), "c2_0218": ("positif", [LN], 0),
    "c1_1105": ("positif", [LN], 0), "c1_0792": ("positif", [RA], 0), "c1_0422": ("positif", [RA], 0),
    "c1_0886": ("positif", [LN], 0), "c1_0938": ("positif", [LN], 0), "c2_0080": ("positif", [RA], 0),
    "c1_0486": ("positif", [RA], 0),
    "c1_0174": ("positif", [RA], 0), "c1_0177": ("positif", [RA], 0), "c2_0250": ("positif", [RA, PL, ST], 0),
    "c1_1051": ("positif", [RA, PL, ST], 0), "c1_0577": ("positif", [RA, ST, FK], 0),
    "c1_0671": ("campuran", [RA, ST], 0), "c1_0587": ("positif", [RA], 0),
    "c1_0669": ("positif", [RA, PL, HG], 0), "c1_1075": ("positif", [RA, PL, ST], 0),
    "c1_0578": ("positif", [ST], 0), "c1_0193": ("positif", [RA], 0), "c1_1207": ("positif", [RA], 0),
    "c1_1203": ("positif", [ST], 1), "c1_0479": ("positif", [RA, ST], 0), "c1_0274": ("campuran", [RA, ST], 1),
    "c2_0109": ("positif", [RA, PL, ST], 0), "c1_0346": ("positif", [ST, FK], 0),
    "c2_0251": ("positif", [RA, PL, HG], 0), "c2_0211": ("positif", [RA, HG, ST, WT], 0),
    "c1_0857": ("positif", [RA, ST], 0),
}
KAT = [RA, WT, PL, HG, ST, FK, LK, LN]
C = pd.read_excel(R / "data" / "dataset_uji_latih_v4.xlsx", sheet_name="Cadangan_Real").set_index("id")
rows = []
for id_, (s3, kat, ragu) in L.items():
    assert id_ in C.index and set(kat) <= set(KAT) and s3 in ("positif", "negatif", "campuran"), id_
    rows.append({"id": id_, "rating": C.loc[id_, "rating"], "teks_ulasan": str(C.loc[id_, "teks_ulasan"]).strip(),
                 "label": "positif", "label_3kelas": s3, **{f"kat_{k}": int(k in kat) for k in KAT}, "ragu": ragu})
D = pd.DataFrame(rows)
D.to_csv(R / "data" / "validasi_baru.csv", index=False)
print(len(D), D.label_3kelas.value_counts().to_dict(), "ragu:", int(D.ragu.sum()),
      {k: int(D[f"kat_{k}"].sum()) for k in KAT})
