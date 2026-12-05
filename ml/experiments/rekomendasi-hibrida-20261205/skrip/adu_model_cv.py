"""Adu model VERSI CV: B5 dan EASE menyetel parameternya sendiri.

Berbeda dari adu_model.py yang memakai parameter beku (sakelar CV mati), skrip
ini menyalakan CV sehingga C untuk B5 dan lambda untuk EASE dipilih dari data
latih lipatan lewat rolling-origin internal. Ini membuat perbandingan setara
dengan hibrida, yang parameternya disapu 35 kombinasi pada tugas 8.

Semua sistem diukur pada lipatan yang sama, target multi-target yang sama
(seed 42), k=5, dan aturan P1 yang sama. Tanpa menyamakan keempat hal itu,
selisihnya tidak mencerminkan model.

C untuk B5 dan lambda untuk EASE dipilih dari data latih lipatan saja, lewat
rolling-origin internal. Lipatan uji tidak pernah dilihat saat memilih.
"""

from __future__ import annotations

import hashlib
import json
import pathlib
import sys
import time

import numpy as np

# Skrip ada di <eksperimen>/skrip/, akar eksperimen satu tingkat di atas.
W = pathlib.Path(__file__).resolve().parent.parent
sys.path[:] = [str(W / "modul"), str(W), str(pathlib.Path(__file__).resolve().parent)] + [
    p for p in sys.path if "site-packages" in p or p.endswith(("Lib", "lib", "DLLs"))]

import muat as _muat_cek  # noqa: E402

# Skrip ini adu model DENGAN CV. Sakelar bawaannya mati untuk penyusunan model,
# jadi harus dinyalakan di sini sebelum pilih_C/pilih_lambda dipanggil. Tanpa
# baris ini keduanya langsung mengembalikan nilai default dan hasilnya menjadi
# identik dengan adu_model.py, padahal docstring menjanjikan CV menyala.
import sakelar_cv as _SCV  # noqa: E402
_SCV.PAKAI_CV = True

# Penjaga modul senama. Semua modul ada di <eksperimen>/modul/. Bila Python
# memuat modul lain bernama muat, muat_unit() bisa pulang 0 baris tanpa galat,
# dan seluruh angka di hasil/ jadi tidak sah. Lebih baik gagal berisik.
if pathlib.Path(_muat_cek.__file__).resolve().parent != W / "modul":
    raise RuntimeError(
        f"modul muat yang termuat salah: {_muat_cek.__file__}. "
        f"Harus dari {W / 'modul'}. Urutan impor: muat SEBELUM beban_v2."
    )

import aturan as P1  # noqa: E402
import b5_r4 as B5M  # noqa: E402
import bagi_waktu as BW  # noqa: E402
import evaluasi_v2 as EV  # noqa: E402
import fitur_r4 as F  # noqa: E402
import muat  # noqa: E402
import task4_ease as EZ  # noqa: E402
from data_v2 import muat_unit  # noqa: E402
from jalankan_baseline import potong_dev  # noqa: E402

KUNCI = json.loads((W / "run_config.json").read_text(encoding="utf-8"))
K = KUNCI["k"]


def saring_p1(saran_urut, ker, menu, k=K):
    """Top-k setelah aturan P1, tie-break id."""
    legal = set(P1.saring(list(saran_urut), ker, menu))
    return [m for m in saran_urut if m in legal and m not in ker][:k]


def main() -> None:
    mulai = time.perf_counter()
    df = muat_unit()
    menu = muat.muat_menu()
    urut = F.urutan_menu(menu)
    df_dev, hari_hold = potong_dev(df)
    lap = BW.lipatan_berurutan(df_dev, n=KUNCI["n_lipatan"],
                              embargo_hari=KUNCI["embargo_hari"],
                              blok_hari=KUNCI["blok_uji_hari"], periksa_pra=False)
    print(f"dev {df_dev['tanggal'].nunique()} hari, {len(lap)} lipatan, k={K}")
    print("holdout tidak dibaca:", hari_hold[0], "..", hari_hold[-1], "\n")

    hasil = {"B5": [], "EASE": []}

    for l in lap:
        df_latih, df_uji = l["df_latih"], l["df_uji"]
        nomor = l["nomor"]
        t0 = time.perf_counter()

        # target dan konteks: SAMA untuk semua sistem
        kon, tgt, idx = EV.holdout_multi_target(df_uji["items"].tolist(), seed=KUNCI["seed"])
        df_u = df_uji.iloc[idx].reset_index(drop=True)
        baris = [{"tipe_hari": r.tipe_hari, "jam": int(r.jam),
                  "jumlah_orang": int(r.jumlah_orang)} for r in df_u.itertuples(index=False)]
        if len(kon) != len(baris):
            raise ValueError(f"{len(kon)} konteks vs {len(baris)} baris")

        # ---------- B5 ----------
        tun_c = B5M.pilih_C(df_latih, menu, urut, seed=KUNCI["seed"], k=K)
        C = tun_c["C_terpilih"]
        baris_latih = [{"tipe_hari": r.tipe_hari, "jam": int(r.jam),
                        "jumlah_orang": int(r.jumlah_orang)}
                       for r in df_latih.itertuples(index=False)]
        Xl = B5M.bangun_fitur([set(x) for x in df_latih["items"]], baris_latih, urut)
        Yl = B5M.bangun_target([set(x) for x in df_latih["items"]], urut)
        m5 = B5M.B5(urut, menu, C).latih(Xl, Yl)

        Xu = B5M.bangun_fitur(kon, baris, urut)
        S5 = m5.skor(Xu)
        if S5.shape != (len(kon), len(urut)):
            raise ValueError(f"skor B5 {S5.shape}, harus ({len(kon)}, {len(urut)})")
        saran5 = []
        for i, ker in enumerate(kon):
            ur = [urut[j] for j in np.argsort(-S5[i], kind="stable")]
            saran5.append(saring_p1(ur, ker, menu))

        # ---------- EASE ----------
        tun_l = EZ.pilih_lambda(df_latih, urut)
        lam = tun_l["lambda_terpilih"]
        Xl2 = EZ.matriks_keranjang([set(x) for x in df_latih["items"]], urut)
        Bm = EZ.ease_latih(Xl2, lam)
        Xu2 = EZ.matriks_keranjang(kon, urut)
        Se = EZ.ease_skor(Xu2, Bm)
        sarane = []
        for i, ker in enumerate(kon):
            ur = [urut[j] for j in np.argsort(-Se[i], kind="stable")]
            sarane.append(saring_p1(ur, ker, menu))

        for nama, saran, extra in (("B5", saran5, {"C": C}),
                                   ("EASE", sarane, {"lambda": lam})):
            assert all(not (set(s) & set(kk)) for s, kk in zip(saran, kon)), \
                f"{nama}: saran memuat item konteks"
            hr = EV.hit_rate(saran, tgt, K)
            p5 = EV.precision(saran, tgt, K)
            assert hr > 0, f"{nama}: HR@5 nol"
            catat = {"lipatan": nomor, "n_kasus": len(kon), "HR@5": hr, "P@5": p5}
            catat.update(extra)
            hasil[nama].append(catat)
            print(f"  f{nomor} {nama:5s} HR@5 {hr:.6f} P@5 {p5:.6f} {extra}")

        print(f"        ({time.perf_counter()-t0:.0f}s untuk lipatan ini)")

    print()
    ringkas = {}
    hib = json.loads((W / "hasil" / "hasil_hibrida.json").read_text(encoding="utf-8"))
    base = json.loads((W / "hasil" / "hasil_baseline.json").read_text(encoding="utf-8"))
    for nama in ("B5", "EASE"):
        hr = [r["HR@5"] for r in hasil[nama]]
        ringkas[nama] = {"HR@5_rata": float(np.mean(hr)), "per_lipatan": hr}
        print(f"{nama:5s}: HR@5 rata {np.mean(hr):.6f}")

    print(f"B1   : HR@5 rata {base['ringkasan']['B1']['HR@5_rata']:.6f}")
    print(f"hibrida: HR@5 rata {hib['ringkasan']['HR@5_hibrida_rata']:.6f}")

    # bootstrap berpasangan hibrida vs tiap penantang
    rng = np.random.default_rng(KUNCI["seed"])
    hib_hr = [r["HR@5_hibrida"] for r in hib["per_lipatan"]]
    for nama in ("B5", "EASE"):
        sel = np.asarray([h - x for h, x in zip(hib_hr, ringkas[nama]["per_lipatan"])])
        boot = np.asarray([rng.choice(sel, len(sel), replace=True).mean() for _ in range(2000)])
        ci = [float(np.percentile(boot, 2.5)), float(np.percentile(boot, 97.5))]
        menang = int((sel > 0).sum())
        ringkas[nama]["selisih_vs_hibrida"] = float(sel.mean())
        ringkas[nama]["CI95_vs_hibrida"] = ci
        ringkas[nama]["lipatan_hibrida_menang"] = menang
        tanda = "hibrida unggul" if ci[0] > 0 else ("penantang unggul" if ci[1] < 0 else "tidak terpisah")
        print(f"hibrida - {nama:5s}: {sel.mean():+.6f} CI95 {[round(x,6) for x in ci]} "
              f"| hibrida menang {menang}/5 | {tanda}")

    keluar = {"protokol": KUNCI, "hasil": hasil, "ringkasan": ringkas,
              "detik": round(time.perf_counter() - mulai, 1)}
    teks = json.dumps(keluar, indent=2, ensure_ascii=False, sort_keys=True) + "\n"
    (W / "hasil" / "hasil_adu_model_cv.json").write_bytes(teks.encode("utf-8"))
    print(f"\nhasil_adu_model_cv.json sha256 {hashlib.sha256(teks.encode()).hexdigest()[:16]}")


if __name__ == "__main__":
    main()
