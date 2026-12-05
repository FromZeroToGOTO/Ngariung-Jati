"""Tugas 11: uji artefak lewat jalur layanan repo yang sebenarnya.

Artefak yang lolos evaluasi belum tentu lolos `rekomendasi_api`. Skrip ini
memuat lewat `lengkapi_artefak`, memanggil `recommend()` pada empat kasus,
memastikan aturan P1 bekerja, menguji tanpa pandas dan numpy, menghitung
gerbang keranjang kosong, dan mengukur latensi.
"""

from __future__ import annotations

import json
import pathlib
import sys
import time

# Skrip ini ada di <eksperimen>/skrip/. Artefak ada di <repo>/ml/models/, dan
# kode layanan ada di <repo>/ml/service/. Semua jalur dihitung dari letak skrip,
# tidak ditulis absolut, supaya tetap jalan bila repo dipindah.
EXP = pathlib.Path(__file__).resolve().parent.parent
REPO = EXP.parents[2]
W = EXP
SVC = REPO / "ml" / "service"

sys.path[:] = [str(SVC), str(EXP / "modul"), str(EXP), str(pathlib.Path(__file__).resolve().parent)] + [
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

from app.rekomendasi import rekomendasi_api as R  # noqa: E402

ARTEFAK = REPO / "ml" / "models" / "hibrida_c1.joblib"
MENU_FAVORIT = {"M03", "M04", "M11", "M23", "M05"}


def muat():
    """Muat artefak lewat jalur yang dipakai layanan."""
    bundle = joblib.load(ARTEFAK)
    return R.lengkapi_artefak(bundle["model"])


def siapkan_menu(model):
    """menu_tersedia berbentuk seperti yang dikirim lapisan api."""
    menu = model["menu"]
    hasil = []
    for kode in sorted(menu):
        entri = menu[kode]
        tag = entri.get("tag", "")
        hasil.append({
            "menu_item_id": kode,
            "nama": entri["nama"],
            "kategori": entri.get("kategori", ""),
            "tag": [t for t in str(tag).split(";") if t],
            "varian": [{"id": f"{kode}-V1", "nama": "Reguler", "harga": 25000}],
        })
    return hasil


def kasus(label, isi_keranjang, menu_tersedia, beban=None):
    """Satu payload permintaan."""
    payload = {
        "keranjang": [{"menu_item_id": k, "menu_variant_id": f"{k}-V1", "jumlah": 1}
                      for k in isi_keranjang],
        "menu_tersedia": menu_tersedia,
        "preferensi": [],
        "jumlah_orang": 4,
        "budget_per_orang": None,
        "waktu": "2026-12-05T12:00:00+07:00",
    }
    if beban is not None:
        payload["beban_dapur"] = beban
    return payload


def main() -> None:
    model = muat()
    menu_tersedia = siapkan_menu(model)
    print(f"artefak dimuat lewat lengkapi_artefak: {len(menu_tersedia)} menu")

    hasil = {"kasus": {}, "gerbang": {}}

    # --- empat kasus ------------------------------------------------------
    uji = [
        ("kosong", []),
        ("satu_menu", ["M01"]),
        ("dua_minuman_satu_makanan", ["D02", "D04", "M01"]),
        ("andalan", ["M03"]),
    ]
    for label, isi in uji:
        out = R.recommend(kasus(label, isi, menu_tersedia), model, k=5)
        saran = [x["menu_item_id"] for x in out["rekomendasi"]]
        alasan = [x.get("alasan", "") for x in out["rekomendasi"]]
        hasil["kasus"][label] = {"saran": saran, "alasan": alasan,
                                 "model_versi": out.get("model_versi")}
        print(f"  {label:24s} -> {saran}")
        print(f"    alasan: {alasan[0] if alasan else '-'}")
        assert not (set(saran) & set(isi)), f"{label}: saran memuat item keranjang"

    # --- aturan P1: dua minuman + satu makanan tidak boleh menyarankan minuman
    saran_p1 = hasil["kasus"]["dua_minuman_satu_makanan"]["saran"]
    minuman = {k for k in saran_p1
               if model["menu"].get(k, {}).get("kategori", "").lower() == "minuman"}
    print(f"\naturan P1: minuman di saran = {sorted(minuman)}")
    assert not minuman, f"P1 gagal: menyarankan minuman {minuman}"
    hasil["gerbang"]["aturan_p1"] = {"lulus": True, "saran": saran_p1}

    # --- tanpa pandas dan numpy -------------------------------------------
    import builtins
    asli_import = builtins.__import__
    diblokir = {"pandas", "numpy"}

    def imp(nama, *a, **k):
        if nama.split(".")[0] in diblokir:
            raise ImportError(f"{nama} diblokir untuk uji")
        return asli_import(nama, *a, **k)

    builtins.__import__ = imp
    try:
        out = R.recommend(kasus("tanpa_pandas", ["M01"], menu_tersedia), model, k=5)
        saran_tanpa = [x["menu_item_id"] for x in out["rekomendasi"]]
        # modul sudah termuat, jadi ini menguji jalur recommend, bukan impor ulang
        print(f"tanpa pandas/numpy aktif: {len(saran_tanpa)} saran {saran_tanpa}")
        hasil["gerbang"]["tanpa_pandas"] = {"lulus": len(saran_tanpa) > 0,
                                            "saran": saran_tanpa}
    except ImportError as e:
        hasil["gerbang"]["tanpa_pandas"] = {"lulus": False, "galat": str(e)}
        raise AssertionError(f"recommend butuh pandas/numpy: {e}")
    finally:
        builtins.__import__ = asli_import

    # --- gerbang keranjang kosong ----------------------------------------
    ambang = model["ambang_dapur"]
    print(f"\ngerbang keranjang kosong, ambang_dapur {ambang:.0f}")
    for label, beban in (("beban_rendah", 0), ("beban_tinggi", int(ambang) + 5)):
        out = R.recommend(kasus(label, [], menu_tersedia, beban=beban), model, k=5)
        saran = [x["menu_item_id"] for x in out["rekomendasi"]]
        kena = MENU_FAVORIT & set(saran)
        hasil["gerbang"]["keranjang_kosong_" + label] = {
            "saran": saran, "favorit_terpenuhi": f"{len(kena)}/5",
            "favorit": sorted(kena)}
        print(f"  {label:14s} beban {beban:>3d} -> {saran} | favorit {len(kena)}/5")

    # --- latensi ----------------------------------------------------------
    payload = kasus("latensi", ["M01"], menu_tersedia)
    for _ in range(20):
        R.recommend(payload, model, k=5)
    lat = []
    for _ in range(500):
        t0 = time.perf_counter()
        R.recommend(payload, model, k=5)
        lat.append((time.perf_counter() - t0) * 1000)
    lat.sort()
    p50, p95 = lat[250], lat[475]
    print(f"\nlatensi 500 panggilan: p50 {p50:.3f} ms | p95 {p95:.3f} ms")
    hasil["latensi"] = {"p50_ms": p50, "p95_ms": p95, "n": len(lat)}

    teks = json.dumps(hasil, indent=2, ensure_ascii=False, sort_keys=True) + "\n"
    (W / "hasil" / "hasil_uji_repo.json").write_bytes(teks.encode("utf-8"))
    print("hasil_uji_repo.json ditulis")


if __name__ == "__main__":
    main()
