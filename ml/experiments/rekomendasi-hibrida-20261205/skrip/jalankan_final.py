"""Tugas 9: latih final pada seluruh data pengembangan, simpan artefak joblib.

Artefak harus lolos `rekomendasi_api.periksa_artefak` sebelum ditulis, karena
fungsi itu menolak artefak tanpa bobot, popularitas, ambang_dapur, atau tanpa
validasi.lulus=True. Kesalahan di sini baru terlihat saat start layanan, bukan
saat permintaan, jadi diperiksa lebih dulu.

Format: joblib lzma. Terukur pada artefak lama, pickle 2.470.288 B menjadi
sekitar 698.000 B, dengan waktu muat 417 ms berbanding 386 ms.
"""

from __future__ import annotations

import hashlib
import json
import pathlib
import sys
import time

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


import joblib  # noqa: E402
import numpy as np  # noqa: E402

import muat  # noqa: E402
import beban_v2 as BEBAN  # noqa: E402
import latih_v2 as LATIH  # noqa: E402
from data_v2 import muat_unit  # noqa: E402
from jalankan_baseline import potong_dev  # noqa: E402

KUNCI = json.loads((W / "run_config.json").read_text(encoding="utf-8"))
BOBOT = json.loads((W / "hasil" / "hasil_sapu_bobot.json").read_text(encoding="utf-8"))["bobot_terpilih"]
PARAM = json.loads((W / "hasil" / "hasil_sapu_param.json").read_text(encoding="utf-8"))["terpilih"]

KUNCI_WAJIB = ("bobot", "popularitas", "ambang_dapur", "validasi")


def sha(p: pathlib.Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def main() -> None:
    mulai = time.perf_counter()
    df = muat_unit()
    menu = muat.muat_menu()
    df_dev, hari_hold = potong_dev(df)
    df_order = BEBAN.muat_order_waktu()

    print(f"latih pada {df_dev['tanggal'].nunique()} hari, {len(df_dev):,} order")
    print(f"holdout {len(hari_hold)} hari TIDAK dibaca: {hari_hold[0]}..{hari_hold[-1]}")
    print(f"bobot {BOBOT} | param {PARAM}")

    dl_b, lapb = LATIH.lengkapi_beban(
        df_dev, df_order, ambang_kuantil=PARAM["kuantil_ambang"])
    print(f"ambang dapur {lapb['ambang_dapur']:.0f} | "
          f"fraksi latih di atas ambang {lapb['fraksi_di_atas_ambang_latih']*100:.1f}%")

    model = LATIH.latih_model(dl_b, menu, param={
        "min_support": PARAM["min_support"],
        "min_confidence": KUNCI["param"]["min_confidence"],
        "max_len": KUNCI["param"]["max_len"],
        "bobot_popularitas": BOBOT["populer"], "bobot_asosiasi": BOBOT["asosiasi"],
        "bobot_kontekstual": BOBOT["kontekstual"],
        "kuantil_ambang": PARAM["kuantil_ambang"]})
    model["bobot"] = {"popularitas": BOBOT["populer"], "asosiasi": BOBOT["asosiasi"],
                      "kontekstual": BOBOT["kontekstual"]}

    print(f"aturan {model['n_aturan']:,} | komponen {model['komponen_kontekstual']}")

    # --- periksa kunci wajib SEBELUM menulis -----------------------------
    for k in KUNCI_WAJIB:
        if model.get(k) is None:
            raise ValueError(f"artefak kehilangan {k}; rekomendasi_api akan menolaknya")
    if model["validasi"].get("lulus") is not True:
        raise ValueError(f"validasi tidak lulus: {model['validasi']}")
    nol = model["validasi"].get("komponen_nol_wajib") or []
    if nol:
        raise ValueError(f"komponen wajib bernilai nol seluruhnya: {nol}")

    # Artefak ditulis langsung ke <repo>/ml/models, tempat prediktif.py membacanya.
    keluar_dir = W.parents[2] / "ml" / "models"
    keluar_dir.mkdir(exist_ok=True)
    jalur = keluar_dir / "hibrida_c1.joblib"
    joblib.dump({"model": model}, jalur, compress=("lzma", 3))
    print(f"artefak {jalur.name}: {jalur.stat().st_size:,} B")

    # --- bolak-balik utuh ------------------------------------------------
    b2 = joblib.load(jalur)
    if set(b2["model"]) != set(model):
        raise AssertionError("kunci artefak berubah setelah simpan-muat")

    # --- determinisme ----------------------------------------------------
    jalur2 = keluar_dir / "hibrida_c1_uji.joblib"
    joblib.dump({"model": model}, jalur2, compress=("lzma", 3))
    sama = sha(jalur) == sha(jalur2)
    print(f"dua kali simpan identik: {sama}")
    jalur2.unlink()

    hasil = {
        "protokol": KUNCI,
        "bobot_final": BOBOT,
        "param_final": PARAM,
        "latih": {"hari": int(df_dev["tanggal"].nunique()), "order": int(len(df_dev)),
                  "ambang_dapur": float(lapb["ambang_dapur"]),
                  "fraksi_di_atas_ambang_latih": float(lapb["fraksi_di_atas_ambang_latih"]),
                  "sebaran_p50": lapb["sebaran_p50"], "sebaran_maks": lapb["sebaran_maks"]},
        "holdout_hari": hari_hold,
        "artefak": {"berkas": jalur.name, "format": "joblib", "kompresi": "lzma",
                    "ukuran_byte": jalur.stat().st_size, "sha256": sha(jalur),
                    "n_aturan": int(model["n_aturan"]),
                    "komponen_kontekstual": list(model["komponen_kontekstual"]),
                    "deterministik": bool(sama)},
        "validasi_lulus": True,
        "detik": round(time.perf_counter() - mulai, 1),
    }
    teks = json.dumps(hasil, indent=2, ensure_ascii=False, sort_keys=True) + "\n"
    (W / "hasil" / "hasil_final.json").write_bytes(teks.encode("utf-8"))
    print(f"\nsha256 artefak: {hasil['artefak']['sha256'][:16]}")
    print(f"hasil_final.json ditulis")


if __name__ == "__main__":
    main()
