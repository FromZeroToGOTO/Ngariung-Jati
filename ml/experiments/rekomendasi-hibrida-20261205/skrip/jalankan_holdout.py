"""Tugas 10: buka holdout SEKALI dan laporkan angkanya.

Hanya skrip ini yang menyentuh holdout. Dijalankan sekali. Bila diulang karena
kesalahan skrip, pengulangannya wajib dicatat di laporan.

B5 TIDAK dihitung di sini. Pada data v1 B5 menang di holdout, dan itu perlu
disebut di laporan sebagai pembanding yang tidak sebanding, bukan disembunyikan.
"""

from __future__ import annotations

import json
import pathlib
import sys
import time

# Skrip ada di <eksperimen>/skrip/, akar eksperimen satu tingkat di atas.
W = pathlib.Path(__file__).resolve().parent.parent
sys.path[:] = [str(W / "modul"), str(W), str(pathlib.Path(__file__).resolve().parent)] + [
    p for p in sys.path if "site-packages" in p or p.endswith(("Lib", "lib", "DLLs"))]

# penjaga modul senama: muat harus dari folder ini, bukan folder induk
import muat as _muat_cek  # noqa: E402

# Penjaga modul senama. Semua modul ada di <eksperimen>/modul/. Bila Python
# memuat modul lain bernama muat, muat_unit() bisa pulang 0 baris tanpa galat,
# dan seluruh angka di hasil/ jadi tidak sah. Lebih baik gagal berisik.
if pathlib.Path(_muat_cek.__file__).resolve().parent != W / "modul":
    raise RuntimeError(
        f"modul muat yang termuat salah: {_muat_cek.__file__}. "
        f"Harus dari {W / 'modul'}. Urutan impor: muat SEBELUM beban_v2."
    )

import joblib  # noqa: E402
import numpy as np  # noqa: E402

import beban_v2 as BEBAN  # noqa: E402
import evaluasi_v2 as EV  # noqa: E402
import hibrida_v2 as HV2  # noqa: E402
import kontekstual_v2 as K2  # noqa: E402
import muat  # noqa: E402
import aturan as P1  # noqa: E402
from data_v2 import muat_unit  # noqa: E402

KUNCI = json.loads((W / "run_config.json").read_text(encoding="utf-8"))
HARI_DEV = KUNCI["hari_dev"]


def main() -> None:
    mulai = time.perf_counter()
    # Holdout sudah dibuka sekali pada 2026-12-05 (lihat run_config.json).
    # Skrip ini menolak jalan lagi kecuali diberi --ulang, supaya tidak ada yang
    # mengulang evaluasi holdout tanpa sadar lalu memilih model dari hasilnya.
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--ulang", action="store_true",
                    help="izinkan membuka holdout lagi; catat alasannya di laporan")
    arg = ap.parse_args()
    if not arg.ulang and KUNCI.get("holdout_sudah_dibuka"):
        raise SystemExit(
            "Holdout sudah dibuka sekali. Jalankan dengan --ulang bila memang perlu "
            "mengulang, dan sebutkan pengulangan itu di laporan.")
    kunci_berkas = W if arg.ulang else None
    print(f"berkas kunci: {kunci_berkas} | ada: {kunci_berkas.is_file()}")

    df = muat_unit()
    menu = muat.muat_menu()
    hari = sorted(df["tanggal"].unique().tolist())
    hari_dev, hari_hold = hari[:HARI_DEV], hari[HARI_DEV:]
    print(f"dev {len(hari_dev)} hari | holdout {len(hari_hold)} hari "
          f"{hari_hold[0]}..{hari_hold[-1]}")
    if len(hari_hold) != KUNCI["holdout_hari"]:
        raise ValueError(f"holdout {len(hari_hold)} hari, protokol {KUNCI['holdout_hari']}")

    df_dev = df.loc[df["tanggal"].isin(hari_dev)].copy()
    df_hold = df.loc[df["tanggal"].isin(hari_hold)].copy()
    assert not (set(df_dev["tanggal"]) & set(df_hold["tanggal"])), "hari terbelah"

    bundle = joblib.load(W.parents[2] / "ml" / "models" / "hibrida_c1.joblib")
    model = bundle["model"]
    print(f"artefak: {model['n_aturan']:,} aturan | ambang {model['ambang_dapur']:.0f} "
          f"| bobot {model['bobot']}")

    df_order = BEBAN.muat_order_waktu()
    kon, tgt, idx = EV.holdout_multi_target(df_hold["items"].tolist(), seed=KUNCI["seed"])
    baris = df_hold.iloc[idx].reset_index(drop=True)
    masuk = dict(zip(df_order["order_id"], df_order["masuk"]))
    binfo = BEBAN.BebanPointInTime(df_order)
    beban = np.asarray([binfo.jumlah_pesanan_aktif(int(masuk[r.order_id]), r.kunjungan_id)
                        for r in baris.itertuples()], dtype=np.int64)
    ambang = model["ambang_dapur"]
    fraksi = float((beban >= ambang).mean())
    print(f"kasus uji {len(kon):,} | beban p50 {np.percentile(beban,50):.0f} "
          f"| fraksi di atas ambang {fraksi*100:.1f}%")
    if fraksi == 0.0:
        raise AssertionError("nol kasus di atas ambang pada holdout")

    # --- hibrida ----------------------------------------------------------
    saran_h = []
    for i, ker in enumerate(kon):
        r = baris.iloc[i]
        ctx = K2.bangun_konteks(jumlah_orang=int(r.jumlah_orang),
                                beban_dapur=int(beban[i]), preferensi=[], waktu=None)
        saran_h.append(HV2.rekomendasi(ker, ctx, model, k=KUNCI["k"]))

    # --- B1 pada holdout, dengan aturan P1 yang sama ----------------------
    from baseline_v2 import b1_popularitas_53
    urut1 = b1_popularitas_53(df_dev)
    saran_b1 = [[m for m in P1.saring(list(urut1), ker, menu) if m not in ker][:KUNCI["k"]]
                for ker in kon]

    for nama, saran in (("hibrida", saran_h), ("B1", saran_b1)):
        assert all(not (set(s) & set(kk)) for s, kk in zip(saran, kon)), \
            f"{nama}: saran memuat item konteks"

    hr_h = EV.hit_rate(saran_h, tgt, KUNCI["k"])
    hr_b = EV.hit_rate(saran_b1, tgt, KUNCI["k"])
    rk_h = EV.ringkas_metrik(saran_h, tgt, "hibrida")
    rk_b = EV.ringkas_metrik(saran_b1, tgt, "B1")

    print(f"\nHOLDOUT  hibrida HR@5 {hr_h:.6f} | B1 HR@5 {hr_b:.6f} "
          f"| selisih {hr_h-hr_b:+.6f}")
    print(f"        P@5 hibrida {rk_h.get('P@5',0):.6f} | B1 {rk_b.get('P@5',0):.6f}")

    hasil = {
        "dibuka_pada": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "hari_holdout": hari_hold,
        "n_kasus": len(kon),
        "beban_p50": float(np.percentile(beban, 50)),
        "fraksi_di_atas_ambang": fraksi,
        "hibrida": {"HR@5": hr_h, "P@5": rk_h.get("P@5"),
                    "NDCG@5": rk_h.get("NDCG@5"), "recall@5": rk_h.get("recall@5")},
        "B1": {"HR@5": hr_b, "P@5": rk_b.get("P@5"),
               "NDCG@5": rk_b.get("NDCG@5"), "recall@5": rk_b.get("recall@5")},
        "selisih": hr_h - hr_b,
        "catatan_B5": (
            "B5 (regresi logistik) TIDAK dihitung pada holdout data baru. "
            "Pada data v1 holdout R5, B5 mencapai HR@5 0,777070 melawan hibrida "
            "0,631768. Angka itu tidak sebanding dengan tabel di atas karena "
            "berasal dari 99 hari data lain dengan ambang dapur 13 dan 23.285 aturan."),
        "detik": round(time.perf_counter() - mulai, 1),
    }
    (W / "hasil" / "hasil_holdout.json").write_text(
        json.dumps(hasil, indent=2, ensure_ascii=False, sort_keys=True) + "\n",
        encoding="utf-8")
    print("hasil_holdout.json ditulis")


if __name__ == "__main__":
    main()
