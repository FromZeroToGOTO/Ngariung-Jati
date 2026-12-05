"""Tugas 8a: sapu bobot TANPA latih ulang.

`hibrida_v2.skor_penuh` membaca model["bobot"] setiap kali memberi skor, bukan
saat latih. Jadi model dilatih sekali per lipatan, lalu 25 kombinasi bobot
diuji di atasnya. Terukur sekitar 1,8 detik per kombinasi.

Aturan keputusan ditulis SEBELUM hasil terlihat:
    Ambil bobot dengan HR@5 rata-rata tertinggi pada lipatan 1 sampai 4.
    Lipatan 5 disisakan untuk pemeriksaan. Bila selisih dua teratas di bawah
    0,005, pertahankan bobot awal 0,25/0,50/0,25.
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
AMBANG_SERI = 0.005
GRID = [round(0.1 * i, 1) for i in range(1, 6)]


def kombinasi():
    """Grid 25 kombinasi, kontekstual = 1 dikurangi dua lainnya.

    Bobot awal 0,25/0,50/0,25 ditambahkan EKSPLISIT karena 0,25 tidak ada di
    GRID (langkah 0,1). Tanpa itu tidak ada pembanding terhadap protokol.
    """
    hasil = []
    for wp, wa in itertools.product(GRID, repeat=2):
        wk = round(1.0 - wp - wa, 10)
        if wk < -1e-12:
            continue
        hasil.append((wp, wa, max(wk, 0.0)))
    awal = (KUNCI["bobot_awal_populer"], KUNCI["bobot_awal_asosiasi"],
            KUNCI["bobot_awal_kontekstual"])
    if awal not in hasil:
        hasil.append(awal)
    return hasil


def siapkan_lipatan(df, df_order, menu):
    """Latih satu model per lipatan, kembalikan kasus uji siap pakai."""
    _, _, lap = bangun_lipatan(df)
    siap = []
    for l in lap:
        dl_b, lapb = LATIH.lengkapi_beban(
            l["df_latih"], df_order, ambang_kuantil=KUNCI["param"]["kuantil_ambang"])
        model = LATIH.latih_model(dl_b, menu, param={
            "min_support": KUNCI["param"]["min_support"],
            "min_confidence": KUNCI["param"]["min_confidence"],
            "max_len": KUNCI["param"]["max_len"],
            "bobot_popularitas": KUNCI["bobot_awal_populer"],
            "bobot_asosiasi": KUNCI["bobot_awal_asosiasi"],
            "bobot_kontekstual": KUNCI["bobot_awal_kontekstual"],
            "kuantil_ambang": KUNCI["param"]["kuantil_ambang"],
        })

        kon, tgt, idx = EV.holdout_multi_target(
            l["df_uji"]["items"].tolist(), seed=KUNCI["seed"])
        baris = l["df_uji"].iloc[idx].reset_index(drop=True)
        masuk = dict(zip(df_order["order_id"], df_order["masuk"]))
        binfo = BEBAN.BebanPointInTime(df_order)
        beban = np.asarray([
            binfo.jumlah_pesanan_aktif(int(masuk[r.order_id]), r.kunjungan_id)
            for r in baris.itertuples()], dtype=np.int64)

        siap.append({
            "nomor": l["nomor"], "model": model, "kon": kon, "tgt": tgt,
            "baris": baris, "beban": beban, "ambang": lapb["ambang_dapur"],
        })
    return siap


def hr_untuk(item, bobot):
    """HR@5 untuk satu kombinasi bobot pada satu lipatan."""
    model = dict(item["model"])
    model["bobot"] = {
        "popularitas": bobot[0], "asosiasi": bobot[1], "kontekstual": bobot[2]}
    kena = 0
    for i, ker in enumerate(item["kon"]):
        r = item["baris"].iloc[i]
        konteks = K2.bangun_konteks(
            jumlah_orang=int(r.jumlah_orang), beban_dapur=int(item["beban"][i]),
            preferensi=[], waktu=None)
        saran = HV2.rekomendasi(ker, konteks, model, k=KUNCI["k"])
        if set(saran) & set(item["tgt"][i]):
            kena += 1
    return kena / len(item["kon"])


def main() -> None:
    mulai = time.perf_counter()
    df = muat_unit()
    menu = muat.muat_menu()
    df_order = BEBAN.muat_order_waktu()
    siap = siapkan_lipatan(df, df_order, menu)

    tabel = []
    for bobot in kombinasi():
        baris = {"populer": bobot[0], "asosiasi": bobot[1], "kontekstual": bobot[2],
                 "per_lipatan": {}}
        for item in siap:
            baris["per_lipatan"][item["nomor"]] = hr_untuk(item, bobot)
        hr = list(baris["per_lipatan"].values())
        baris["HR@5_rata_1_4"] = float(np.mean(hr[:4]))
        baris["HR@5_lipatan_5"] = float(hr[4])
        tabel.append(baris)
        print(f"  {bobot[0]:.1f}/{bobot[1]:.1f}/{bobot[2]:.1f}  "
              f"rata 1-4 {baris['HR@5_rata_1_4']:.6f}  f5 {hr[4]:.6f}")

    urut = sorted(tabel, key=lambda r: -r["HR@5_rata_1_4"])
    teratas, kedua = urut[0], urut[1]
    selisih = teratas["HR@5_rata_1_4"] - kedua["HR@5_rata_1_4"]

    bobot_awal = {"populer": KUNCI["bobot_awal_populer"],
                  "asosiasi": KUNCI["bobot_awal_asosiasi"],
                  "kontekstual": KUNCI["bobot_awal_kontekstual"]}
    baris_awal = next(r for r in tabel
                      if r["populer"] == bobot_awal["populer"]
                      and r["asosiasi"] == bobot_awal["asosiasi"]
                      and r["kontekstual"] == bobot_awal["kontekstual"])

    if selisih < AMBANG_SERI:
        terpilih = bobot_awal
        alasan = (f"selisih dua teratas {selisih:.6f} di bawah {AMBANG_SERI}; "
                  "bobot awal dipertahankan")
    else:
        terpilih = {"populer": teratas["populer"], "asosiasi": teratas["asosiasi"],
                    "kontekstual": teratas["kontekstual"]}
        alasan = f"HR@5 rata 1-4 tertinggi {teratas['HR@5_rata_1_4']:.6f}, selisih {selisih:.6f}"

    # pemeriksaan lipatan 5
    turun = teratas["HR@5_rata_1_4"] - teratas["HR@5_lipatan_5"]
    if turun > 0.02:
        alasan += (f"; TETAPI lipatan 5 turun {turun:.6f} lebih dari 0,02, "
                   "indikasi penyetelan berlebih, kembali ke bobot awal")
        terpilih = bobot_awal

    print(f"\nbobot terpilih: {terpilih}")
    print(f"alasan: {alasan}")
    print(f"bobot awal: {bobot_awal} HR@5 rata 1-4 {baris_awal['HR@5_rata_1_4']:.6f}")

    keluar = {
        "aturan_keputusan": {
            "dipilih_dari": "lipatan 1-4", "lipatan_5_disisakan": True,
            "ambang_seri": AMBANG_SERI, "ambang_turun_lipatan_5": 0.02},
        "bobot_awal": bobot_awal,
        "bobot_terpilih": terpilih,
        "alasan": alasan,
        "HR@5_rata_1_4_bobot_awal": baris_awal["HR@5_rata_1_4"],
        "tabel": tabel,
        "n_kombinasi": len(tabel),
        "total_detik": round(time.perf_counter() - mulai, 1),
    }
    teks = json.dumps(keluar, indent=2, ensure_ascii=False, sort_keys=True) + "\n"
    (W / "hasil" / "hasil_sapu_bobot.json").write_bytes(teks.encode("utf-8"))
    print(f"hasil_sapu_bobot.json sha256 {hashlib.sha256(teks.encode()).hexdigest()[:16]}")


if __name__ == "__main__":
    main()
