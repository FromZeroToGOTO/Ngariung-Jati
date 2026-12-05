"""Tugas 8b: sapu min_support dan kuantil_ambang, yang butuh latih ulang.

Data baru menghasilkan sekitar 9.600 aturan, sedangkan artefak lama 23.285.
Perbedaan itu wajar karena jumlah order berbeda, tetapi ambang 0,005 perlu
diperiksa pada volume data ini.

Sembilan kombinasi pada lipatan 1 sampai 3. Lipatan 4 dan 5 tidak dipakai
memilih, supaya masih ada blok yang belum dilihat saat memutuskan.
"""

from __future__ import annotations

import hashlib
import itertools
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
# Penjaga modul senama. Semua modul ada di <eksperimen>/modul/. Bila Python
# memuat modul lain bernama muat, muat_unit() bisa pulang 0 baris tanpa galat,
# dan seluruh angka di hasil/ jadi tidak sah. Lebih baik gagal berisik.
if pathlib.Path(_muat_cek.__file__).resolve().parent != W / "modul":
    raise RuntimeError(
        f"modul muat yang termuat salah: {_muat_cek.__file__}. "
        f"Harus dari {W / 'modul'}. Urutan impor: muat SEBELUM beban_v2."
    )


import muat  # noqa: E402
import beban_v2 as BEBAN  # noqa: E402
import evaluasi_v2 as EV  # noqa: E402
import hibrida_v2 as HV2  # noqa: E402
import kontekstual_v2 as K2  # noqa: E402
import latih_v2 as LATIH  # noqa: E402
from data_v2 import muat_unit  # noqa: E402
from jalankan_baseline import bangun_lipatan  # noqa: E402

KUNCI = json.loads((W / "run_config.json").read_text(encoding="utf-8"))
BOBOT = json.loads((W / "hasil" / "hasil_sapu_bobot.json").read_text(encoding="utf-8"))["bobot_terpilih"]
GRID_SUP = (0.003, 0.005, 0.008)
GRID_KUA = (0.70, 0.80, 0.90)
LIPATAN_PILIH = (1, 2, 3)
AMBANG_SERI = 0.005


def hitung(df_latih, df_uji, df_order, menu, sup, kua):
    """Latih dan evaluasi satu kombinasi pada satu lipatan."""
    dl_b, lapb = LATIH.lengkapi_beban(df_latih, df_order, ambang_kuantil=kua)
    model = LATIH.latih_model(dl_b, menu, param={
        "min_support": sup, "min_confidence": KUNCI["param"]["min_confidence"],
        "max_len": KUNCI["param"]["max_len"],
        "bobot_popularitas": BOBOT["populer"], "bobot_asosiasi": BOBOT["asosiasi"],
        "bobot_kontekstual": BOBOT["kontekstual"], "kuantil_ambang": kua})

    kon, tgt, idx = EV.holdout_multi_target(df_uji["items"].tolist(), seed=KUNCI["seed"])
    baris = df_uji.iloc[idx].reset_index(drop=True)
    masuk = dict(zip(df_order["order_id"], df_order["masuk"]))
    binfo = BEBAN.BebanPointInTime(df_order)
    beban = np.asarray([binfo.jumlah_pesanan_aktif(int(masuk[r.order_id]), r.kunjungan_id)
                        for r in baris.itertuples()], dtype=np.int64)

    fraksi = float((beban >= lapb["ambang_dapur"]).mean())
    if fraksi == 0.0:
        raise AssertionError(
            f"kuantil {kua}: nol kasus di atas ambang, komponen tidak menyala")

    kena = 0
    for i, ker in enumerate(kon):
        r = baris.iloc[i]
        ctx = K2.bangun_konteks(jumlah_orang=int(r.jumlah_orang),
                                beban_dapur=int(beban[i]), preferensi=[], waktu=None)
        if set(HV2.rekomendasi(ker, ctx, model, k=KUNCI["k"])) & set(tgt[i]):
            kena += 1
    return {
        "HR@5": kena / len(kon), "n_aturan": int(model["n_aturan"]),
        "ambang_dapur": float(lapb["ambang_dapur"]), "fraksi_di_atas": fraksi,
        "n_kasus": len(kon),
    }


def main() -> None:
    mulai = time.perf_counter()
    df = muat_unit()
    menu = muat.muat_menu()
    df_order = BEBAN.muat_order_waktu()
    _, _, lap = bangun_lipatan(df)
    pilih = [l for l in lap if l["nomor"] in LIPATAN_PILIH]

    tabel = []
    for sup, kua in itertools.product(GRID_SUP, GRID_KUA):
        t0 = time.perf_counter()
        per = {}
        for l in pilih:
            per[l["nomor"]] = hitung(l["df_latih"], l["df_uji"], df_order, menu, sup, kua)
        hr = [per[k]["HR@5"] for k in sorted(per)]
        aturan = int(np.mean([per[k]["n_aturan"] for k in sorted(per)]))
        tabel.append({
            "min_support": sup, "kuantil_ambang": kua,
            "HR@5_rata_1_3": float(np.mean(hr)), "n_aturan_rata": aturan,
            "per_lipatan": per})
        print(f"  sup {sup:.3f} kua {kua:.2f} -> HR@5 {np.mean(hr):.6f} "
              f"| aturan {aturan:,} | {time.perf_counter()-t0:.0f}s")

    urut = sorted(tabel, key=lambda r: -r["HR@5_rata_1_3"])
    teratas, kedua = urut[0], urut[1]
    selisih = teratas["HR@5_rata_1_3"] - kedua["HR@5_rata_1_3"]

    awal = next(r for r in tabel
                if r["min_support"] == KUNCI["param"]["min_support"]
                and r["kuantil_ambang"] == KUNCI["param"]["kuantil_ambang"])

    if selisih < AMBANG_SERI:
        terpilih_sup = KUNCI["param"]["min_support"]
        terpilih_kua = KUNCI["param"]["kuantil_ambang"]
        alasan = f"selisih dua teratas {selisih:.6f} di bawah {AMBANG_SERI}; nilai protokol dipertahankan"
    else:
        terpilih_sup = teratas["min_support"]
        terpilih_kua = teratas["kuantil_ambang"]
        alasan = f"HR@5 tertinggi {teratas['HR@5_rata_1_3']:.6f}, selisih {selisih:.6f}"

    print(f"\nterpilih: min_support {terpilih_sup} | kuantil {terpilih_kua}")
    print(f"alasan: {alasan}")
    print(f"nilai protokol: HR@5 {awal['HR@5_rata_1_3']:.6f} | aturan {awal['n_aturan_rata']:,}")

    # pemeriksaan pada lipatan 4 dan 5, yang tidak dipakai memilih
    print("\n=== pemeriksaan pada lipatan 4 dan 5 (tidak dipakai memilih) ===")
    cek = {}
    for l in [x for x in lap if x["nomor"] in (4, 5)]:
        h = hitung(l["df_latih"], l["df_uji"], df_order, menu, terpilih_sup, terpilih_kua)
        h_awal = hitung(l["df_latih"], l["df_uji"], df_order, menu,
                        KUNCI["param"]["min_support"], KUNCI["param"]["kuantil_ambang"])
        cek[l["nomor"]] = {"terpilih": h, "protokol": h_awal}
        print(f"  f{l['nomor']}: terpilih {h['HR@5']:.6f} | protokol {h_awal['HR@5']:.6f} "
              f"| selisih {h['HR@5']-h_awal['HR@5']:+.6f}")

    turun = teratas["HR@5_rata_1_3"] - float(np.mean([cek[k]["terpilih"]["HR@5"] for k in cek]))
    if turun > 0.02:
        alasan += f"; TETAPI lipatan 4-5 turun {turun:.6f} lebih dari 0,02, kembali ke nilai protokol"
        terpilih_sup = KUNCI["param"]["min_support"]
        terpilih_kua = KUNCI["param"]["kuantil_ambang"]
        print(f"  turun {turun:.6f} > 0,02 -> kembali ke nilai protokol")

    keluar = {
        "bobot_dipakai": BOBOT,
        "lipatan_dipakai_memilih": list(LIPATAN_PILIH),
        "aturan_keputusan": {"ambang_seri": AMBANG_SERI, "ambang_turun": 0.02},
        "nilai_protokol": {"min_support": KUNCI["param"]["min_support"],
                           "kuantil_ambang": KUNCI["param"]["kuantil_ambang"],
                           "HR@5_rata_1_3": awal["HR@5_rata_1_3"]},
        "terpilih": {"min_support": terpilih_sup, "kuantil_ambang": terpilih_kua},
        "alasan": alasan,
        "pemeriksaan_lipatan_4_5": cek,
        "tabel": tabel,
        "total_detik": round(time.perf_counter() - mulai, 1),
    }
    teks = json.dumps(keluar, indent=2, ensure_ascii=False, sort_keys=True) + "\n"
    (W / "hasil" / "hasil_sapu_param.json").write_bytes(teks.encode("utf-8"))
    print(f"hasil_sapu_param.json sha256 {hashlib.sha256(teks.encode()).hexdigest()[:16]}")


if __name__ == "__main__":
    main()
