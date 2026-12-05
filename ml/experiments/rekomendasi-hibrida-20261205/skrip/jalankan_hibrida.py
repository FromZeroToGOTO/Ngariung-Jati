"""Tugas 7: latih hibrida pada data final, lima lipatan berurutan.

Yang dijaga:
    - Beban dapur dihitung dari SELURUH order, bukan hanya periode latih.
      Membatasi ke periode latih mematikan komponen cepat saji sepenuhnya.
    - Fraksi kasus di atas ambang dicetak SEBELUM angka apa pun dilaporkan.
      Bila nol, komponen tidak menyala dan ablasi apa pun tidak sah.
    - Konteks uji tidak boleh memuat target.
    - Bobot dipakai dari protokol (bentuk terormalisasi 0,25/0,50/0,25).
"""

from __future__ import annotations

import hashlib
import json
import pathlib
import sys
import time

import numpy as np
import pandas as pd

# Skrip ada di <eksperimen>/skrip/, akar eksperimen satu tingkat di atas.
W = pathlib.Path(__file__).resolve().parent.parent
sys.path[:] = [str(W / "modul"), str(W), str(pathlib.Path(__file__).resolve().parent)] + [
    p for p in sys.path if "site-packages" in p or p.endswith(("Lib", "lib", "DLLs"))]

import muat as _muat_cek  # noqa: E402
# Penjaga modul senama. Semua modul ada di <eksperimen>/modul/. Bila Python
# memuat modul lain bernama muat, muat_unit() bisa pulang 0 baris tanpa galat,
# dan seluruh angka di hasil/ jadi tidak sah. Lebih baik gagal berisik.
if pathlib.Path(_muat_cek.__file__).resolve().parent != W / "modul":
    raise RuntimeError(
        f"modul muat yang termuat salah: {_muat_cek.__file__}. "
        f"Harus dari {W / 'modul'}. Urutan impor: muat SEBELUM beban_v2."
    )


import baseline_v2 as BASE  # noqa: E402
import muat  # noqa: E402
import beban_v2 as BEBAN  # noqa: E402
import evaluasi_v2 as EV  # noqa: E402
import hibrida_v2 as HV2  # noqa: E402
import kontekstual_v2 as K2  # noqa: E402
import latih_v2 as LATIH  # noqa: E402
from data_v2 import muat_unit  # noqa: E402
from jalankan_baseline import bangun_lipatan  # noqa: E402

KUNCI = json.loads((W / "run_config.json").read_text(encoding="utf-8"))


def bobot_protokol() -> dict:
    return {
        "popularitas": KUNCI["bobot_awal_populer"],
        "asosiasi": KUNCI["bobot_awal_asosiasi"],
        "kontekstual": KUNCI["bobot_awal_kontekstual"],
    }


def main() -> None:
    mulai = time.perf_counter()
    df = muat_unit()
    menu = muat.muat_menu()
    df_dev, hari_hold, lap = bangun_lipatan(df)
    df_order = BEBAN.muat_order_waktu()
    bobot = bobot_protokol()
    print(f"bobot dipakai: {bobot} (jumlah {sum(bobot.values()):.2f})")
    print(f"order untuk beban: {len(df_order):,} (seluruh data, bukan hanya latih)\n")

    # B1 diambil dari hasil_baseline.json, yang sudah memakai aturan P1.
    # Menghitung B1 ulang di sini tanpa P1 akan membandingkan dua aturan berbeda.
    jalur_base = W / "hasil" / "hasil_baseline.json"
    if not jalur_base.is_file():
        raise FileNotFoundError(
            "hasil_baseline.json belum ada; jalankan jalankan_baseline.py lebih dulu")
    base = json.loads(jalur_base.read_text(encoding="utf-8"))
    b1_per_lipatan = {r["lipatan"]: r["HR@5"] for r in base["per_lipatan"]["B1"]}
    print(f"B1 dari hasil_baseline.json (sudah lewat P1): "
          f"{[round(v, 6) for _, v in sorted(b1_per_lipatan.items())]}\n")

    per_lipatan = []
    for l in lap:
        t0 = time.perf_counter()
        df_latih, df_uji = l["df_latih"], l["df_uji"]

        df_latih_b, lap_beban = LATIH.lengkapi_beban(
            df_latih, df_order, ambang_kuantil=KUNCI["param"]["kuantil_ambang"])

        ambang = lap_beban["ambang_dapur"]
        model = LATIH.latih_model(df_latih_b, menu, param={
            "min_support": KUNCI["param"]["min_support"],
            "min_confidence": KUNCI["param"]["min_confidence"],
            "max_len": KUNCI["param"]["max_len"],
            "bobot_popularitas": bobot["popularitas"],
            "bobot_asosiasi": bobot["asosiasi"],
            "bobot_kontekstual": bobot["kontekstual"],
            "kuantil_ambang": KUNCI["param"]["kuantil_ambang"],
        })
        model["bobot"] = dict(bobot)

        # --- beban untuk kasus uji, dari seluruh order ---------------------
        peta_masuk = BEBAN.BebanPointInTime(df_order)
        kon, tgt, idx = EV.holdout_multi_target(df_uji["items"].tolist(), seed=KUNCI["seed"])
        baris = df_uji.iloc[idx].reset_index(drop=True)
        assert len(kon) == len(tgt) == len(baris)

        # Waktu masuk tiap order uji diambil dari df_order, bukan dari df_uji,
        # karena df_uji hanya membawa jam (bilangan bulat 0..23), bukan menit.
        masuk_per_order = dict(zip(df_order["order_id"], df_order["masuk"]))
        hilang = [o for o in baris["order_id"] if o not in masuk_per_order]
        if hilang:
            raise ValueError(
                f"{len(hilang)} order uji tidak ada di df_order; contoh {hilang[:5]}")

        beban_uji = np.asarray([
            peta_masuk.jumlah_pesanan_aktif(
                int(masuk_per_order[row.order_id]), row.kunjungan_id)
            for row in baris.itertuples()
        ], dtype=np.int64)
        fraksi = float((beban_uji >= ambang).mean())

        # --- penjaga: komponen harus menyala -------------------------------
        print(f"  f{l['nomor']}: ambang {ambang:.0f} | beban uji p50 "
              f"{np.percentile(beban_uji, 50):.0f} maks {beban_uji.max()} "
              f"| fraksi di atas ambang {fraksi * 100:.1f}%")
        print(f"        aturan {model['n_aturan']:,} | komponen {model['komponen_kontekstual']}")
        if fraksi == 0.0:
            raise AssertionError(
                f"lipatan {l['nomor']}: nol kasus uji di atas ambang. "
                "Komponen cepat saji tidak menyala, hentikan sebelum melaporkan angka.")

        saran_h = []
        for i, ker in enumerate(kon):
            assert not (set(ker) & set(tgt[i])), "konteks memuat target"
            r = baris.iloc[i]
            konteks = K2.bangun_konteks(
                jumlah_orang=int(r.jumlah_orang), beban_dapur=int(beban_uji[i]),
                preferensi=[], waktu=None)
            saran_h.append(HV2.rekomendasi(ker, konteks, model, k=KUNCI["k"]))

        assert all(not (set(s) & set(kk)) for s, kk in zip(saran_h, kon)), \
            "hibrida: saran memuat item konteks"
        hr = EV.hit_rate(saran_h, tgt, KUNCI["k"])
        assert hr > 0, "hibrida: HR@5 nol padahal ada saran"

        rh = EV.ringkas_metrik(saran_h, tgt, "hibrida")
        rb = {"HR@5": b1_per_lipatan[l["nomor"]]}
        catat = {
            "lipatan": l["nomor"],
            "n_kasus": len(kon),
            "n_aturan": int(model["n_aturan"]),
            "ambang_dapur": float(ambang),
            "fraksi_di_atas_ambang": fraksi,
            "beban_p50": float(np.percentile(beban_uji, 50)),
            "beban_maks": int(beban_uji.max()),
            "HR@5_hibrida": rh["HR@5"],
            "HR@5_B1": rb["HR@5"],
            "P@5_hibrida": rh.get("P@5", 0.0),
            "selisih": rh["HR@5"] - rb["HR@5"],
            "detik": round(time.perf_counter() - t0, 1),
        }
        per_lipatan.append(catat)
        print(f"        HR@5 hibrida {catat['HR@5_hibrida']:.6f} | B1 {catat['HR@5_B1']:.6f} "
              f"| selisih {catat['selisih']:+.6f} | {catat['detik']}s")

    sel = [r["selisih"] for r in per_lipatan]
    rata_h = float(np.mean([r["HR@5_hibrida"] for r in per_lipatan]))
    rata_b = float(np.mean([r["HR@5_B1"] for r in per_lipatan]))
    menang = int(sum(1 for s in sel if s > 0))

    # --- bootstrap selisih berpasangan ------------------------------------
    rng = np.random.default_rng(KUNCI["seed"])
    sel_arr = np.asarray(sel)
    boot = np.asarray([rng.choice(sel_arr, size=len(sel_arr), replace=True).mean()
                       for _ in range(2000)])
    ci = [float(np.percentile(boot, 2.5)), float(np.percentile(boot, 97.5))]

    print(f"\nrata HR@5 hibrida {rata_h:.6f} | B1 {rata_b:.6f} "
          f"| selisih {rata_h - rata_b:+.6f}")
    print(f"CI95 bootstrap {[round(x, 6) for x in ci]} | menang {menang}/{len(per_lipatan)}")
    lulus = rata_h > rata_b and ci[0] > 0
    print(f"GERBANG: {'LULUS' if lulus else 'GAGAL'} "
          f"(hibrida > B1 dan batas bawah CI95 > 0)")

    keluar = {
        "protokol": KUNCI,
        "bobot_dipakai": bobot,
        "per_lipatan": per_lipatan,
        "ringkasan": {
            "HR@5_hibrida_rata": rata_h,
            "HR@5_B1_rata": rata_b,
            "selisih": rata_h - rata_b,
            "CI95": ci,
            "lipatan_menang": menang,
            "n_lipatan": len(per_lipatan),
            "gerbang_lulus": bool(lulus),
        },
        "total_detik": round(time.perf_counter() - mulai, 1),
    }
    teks = json.dumps(keluar, indent=2, ensure_ascii=False, sort_keys=True) + "\n"
    (W / "hasil" / "hasil_hibrida.json").write_bytes(teks.encode("utf-8"))
    print(f"hasil_hibrida.json sha256 {hashlib.sha256(teks.encode()).hexdigest()[:16]}")


if __name__ == "__main__":
    main()
