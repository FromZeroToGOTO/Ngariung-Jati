"""Task 4 (urutan kerja baru): EASE sebagai kandidat pembanding.

EASE menyelesaikan bobot item-item secara analitik, tanpa iterasi:

    G = X'X + lambda * I
    P = G^-1
    B = -P / diag(P)        diagonal B dinolkan

Skor satu keranjang = X_keranjang @ B. Tidak ada parameter lain selain lambda.
Solusinya unik untuk tiap lambda, jadi hasilnya tidak bergantung inisialisasi.

Kenapa ini kandidat yang layak: dengan 53 item dan keranjang padat, model linear
item-item biasanya kompetitif, dan EASE dikenal kuat justru pada dataset kecil
karena regularisasinya meredam item yang jarang muncul.

ATURAN YANG MENGIKAT:
- lambda dipilih dari data latih lipatan saja, lewat rolling-origin DI DALAM latih.
- grid tetap {10, 50, 200, 500, 1000}. Tidak diperluas setelah melihat hasil.
- lipatan uji tidak pernah dilihat saat memilih lambda.
"""

from __future__ import annotations

import hashlib
import json
import pathlib
import sys
import time

import numpy as np

_MDL = pathlib.Path(__file__).resolve().parent
_A = _MDL.parent
for _p in (str(_MDL),):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import bagi_waktu  # noqa: E402
import b5_r4 as B5M  # noqa: E402
import beban_v2  # noqa: E402
import data_v2  # noqa: E402
import evaluasi_v2 as EV  # noqa: E402
import fitur_r4 as F  # noqa: E402
import latih_v2 as L  # noqa: E402
import muat  # noqa: E402

SEED_TARGET = 42
K = 5
N_LIPATAN = 5
#: Grid tetap. Dikunci di sini dan tidak boleh diperluas setelah hasil terlihat.
GRID_LAMBDA = (10.0, 50.0, 200.0, 500.0, 1000.0)
#: Jumlah blok rolling-origin di dalam data latih untuk memilih lambda.
N_BLOK_TUNING = 3
#: Pembanding dari Task 2, terbukti reproducible di env ini.
B5_RATA_RATA = 0.757652


def matriks_keranjang(daftar_keranjang: list[set[str]], urut: list[str]) -> np.ndarray:
    """Matriks biner (n, M) dari daftar keranjang."""
    posisi = {m: i for i, m in enumerate(urut)}
    X = np.zeros((len(daftar_keranjang), len(urut)), dtype=np.float64)
    for i, ker in enumerate(daftar_keranjang):
        for m in ker:
            j = posisi.get(m)
            if j is None:
                raise ValueError(f"menu {m!r} tidak ada di urutan menu")
            X[i, j] = 1.0
    return X


def ease_latih(X: np.ndarray, lam: float) -> np.ndarray:
    """Hitung matriks bobot item-item EASE (M, M).

    Raises:
        ValueError: bila lam tidak positif atau X kosong.
    """
    if lam is None or float(lam) <= 0:
        raise ValueError(f"lambda harus > 0, bukan {lam!r}")
    if X.ndim != 2 or X.shape[0] == 0:
        raise ValueError(f"X harus 2D tidak kosong, bentuk {X.shape}")
    G = X.T @ X
    G[np.diag_indices_from(G)] += float(lam)
    P = np.linalg.inv(G)
    diag = np.diag(P).copy()
    if np.any(diag == 0):
        raise ValueError("diagonal P memuat nol, B tidak bisa dinormalkan")
    B = -P / diag[None, :]
    np.fill_diagonal(B, 0.0)
    if not np.isfinite(B).all():
        raise ValueError("matriks B memuat nilai tidak hingga")
    return B


def ease_skor(X_uji: np.ndarray, B: np.ndarray) -> np.ndarray:
    """Skor (n, M) = X_uji @ B."""
    if X_uji.shape[1] != B.shape[0]:
        raise ValueError(f"bentuk tidak cocok: X {X_uji.shape} vs B {B.shape}")
    return X_uji @ B


def pilih_lambda(df_latih, urut: list[str]) -> dict:
    """Pilih lambda lewat rolling-origin DI DALAM data latih lipatan.

    Bila `sakelar_cv.PAKAI_CV` False, fungsi ini TIDAK menjalankan rolling-origin
    sama sekali dan langsung mengembalikan DEFAULT_LAMBDA_EASE. Itu permintaan user
    1 Des 2026: CV dimatikan selama penyusunan model, dinyalakan lagi setelah
    evaluasi dan implementasi selesai. Nilai default 10,0 bukan karangan: itulah
    yang dipilih CV pada kelima lipatan Task 4.

    Bila CV menyala: data latih dipecah menjadi N_BLOK_TUNING blok waktu berurutan.
    Untuk tiap blok ke-i (i >= 1), latih dari blok 0..i-1 dan uji di blok i. Lambda
    terbaik adalah yang rata-rata HR@5-nya tertinggi. Seri dipecah dengan memilih
    lambda TERBESAR, karena regularisasi lebih kuat lebih aman pada data sedikit.

    Mengembalikan dict berisi lambda terpilih, skor tiap lambda, dan jumlah
    evaluasi yang dijalankan.
    """
    import sakelar_cv as _SCV
    if not _SCV.PAKAI_CV:
        print(_SCV.pesan_cv_mati("task4_ease.pilih_lambda"))
        # Kunci WAJIB sama dengan jalur CV di bawah (rata_per_lambda, n_blok),
        # kalau tidak pemanggil akan KeyError justru saat CV dimatikan.
        return {
            "lambda_terpilih": _SCV.DEFAULT_LAMBDA_EASE,
            "rata_per_lambda": {}, "n_eval": 0,
            "n_blok": 0, "cv_dimatikan": True,
        }

    hari = sorted(df_latih["tanggal"].unique().tolist())
    if len(hari) < N_BLOK_TUNING + 1:
        raise ValueError(f"hari latih {len(hari)} tidak cukup untuk {N_BLOK_TUNING} blok")
    batas = np.linspace(0, len(hari), N_BLOK_TUNING + 1).astype(int)

    skor_per_lambda: dict[float, list[float]] = {lam: [] for lam in GRID_LAMBDA}
    n_eval = 0
    for i in range(1, N_BLOK_TUNING):
        hari_latih = hari[:batas[i]]
        hari_uji = hari[batas[i]:batas[i + 1]]
        if not hari_latih or not hari_uji:
            continue
        d_latih = df_latih.loc[df_latih["tanggal"].isin(hari_latih)]
        d_uji = df_latih.loc[df_latih["tanggal"].isin(hari_uji)]
        if len(d_latih) == 0 or len(d_uji) == 0:
            continue

        Xl = matriks_keranjang([set(x) for x in d_latih["items"]], urut)
        kon, tgt, idx = EV.holdout_multi_target(
            d_uji["items"].tolist(), seed=SEED_TARGET)
        d_ev = d_uji.iloc[idx].reset_index(drop=True)
        Xu = matriks_keranjang(kon, urut)
        menu_lokal = muat.muat_menu()
        mask = F.saring_legal(kon, urut, menu_lokal)

        for lam in GRID_LAMBDA:
            B = ease_latih(Xl, lam)
            S = ease_skor(Xu, B)
            sar = F.urutkan_skor(S, mask, urut, k=K)
            skor_per_lambda[lam].append(EV.hit_rate(sar, tgt, K))
            n_eval += 1

    rata = {lam: float(np.mean(v)) for lam, v in skor_per_lambda.items() if v}
    if not rata:
        raise ValueError("tidak ada evaluasi tuning yang berhasil")
    # seri -> lambda terbesar
    lam_terpilih = sorted(rata.items(), key=lambda kv: (-kv[1], -kv[0]))[0][0]
    return {
        "lambda_terpilih": lam_terpilih,
        "rata_per_lambda": {str(k): v for k, v in rata.items()},
        "n_eval": n_eval,
        "n_blok": N_BLOK_TUNING,
    }


def main() -> None:
    t0 = time.perf_counter()
    menu = muat.muat_menu()
    urut = F.urutan_menu(menu)
    df = data_v2.muat_unit()
    df_order = beban_v2.muat_order_waktu()

    hari = sorted(df["tanggal"].unique().tolist())
    n_hold = int(round(len(hari) * 0.2))
    df_dev = df.loc[df["tanggal"].isin(hari[:-n_hold])].copy()
    print(f"data pengembangan {len(df_dev):,} order, {len(hari)-n_hold} hari; "
          f"holdout {n_hold} hari tidak disentuh")

    lipatan = bagi_waktu.lipatan_berurutan(df_dev, n=N_LIPATAN, embargo_hari=1)
    per_lipatan = []
    n_eval_total = 0

    for lp in lipatan:
        nomor = lp["nomor"]
        df_latih, df_uji = lp["df_latih"], lp["df_uji"]

        # ---- pilih lambda dari data latih SAJA ----
        tun = pilih_lambda(df_latih, urut)
        n_eval_total += tun["n_eval"]
        lam = tun["lambda_terpilih"]

        # ---- latih di seluruh data latih lipatan dengan lambda terpilih ----
        Xl = matriks_keranjang([set(x) for x in df_latih["items"]], urut)
        B = ease_latih(Xl, lam)

        # ---- uji ----
        kon, tgt, idx = EV.holdout_multi_target(df_uji["items"].tolist(), seed=SEED_TARGET)
        df_u = df_uji.iloc[idx].reset_index(drop=True)
        Xu = matriks_keranjang(kon, urut)
        mask = F.saring_legal(kon, urut, menu)
        sar = F.urutkan_skor(ease_skor(Xu, B), mask, urut, k=K)

        hr = EV.hit_rate(sar, tgt, K)
        p5 = EV.precision(sar, tgt, K)
        # latensi per keranjang
        t1 = time.perf_counter()
        for i in range(len(Xu)):
            ease_skor(Xu[i:i + 1], B)
        lat = (time.perf_counter() - t1) / len(Xu) * 1000

        per_lipatan.append({
            "nomor": nomor, "n_kasus": len(tgt), "lambda": lam,
            "HR@5": hr, "P@5": p5, "latensi_ms_per_keranjang": lat,
            "tuning": tun["rata_per_lambda"], "n_eval_tuning": tun["n_eval"],
        })
        print(f"lipatan {nomor}: lambda={lam:.0f} n={len(tgt):,} "
              f"HR@5={hr:.6f} P@5={p5:.6f} latensi={lat:.3f} ms")

    rata = float(np.mean([h["HR@5"] for h in per_lipatan]))
    sd = float(np.std([h["HR@5"] for h in per_lipatan], ddof=1))
    rata_p5 = float(np.mean([h["P@5"] for h in per_lipatan]))
    selisih = rata - B5_RATA_RATA
    print(f"\nEASE rata-rata 5 lipatan: HR@5 {rata:.6f} (sd {sd:.6f}), P@5 {rata_p5:.6f}")
    print(f"B5 rata-rata (Task 2)   : {B5_RATA_RATA:.6f}")
    print(f"selisih EASE - B5       : {selisih:+.6f}")
    print(f"total evaluasi tuning   : {n_eval_total} "
          f"(batas rencana 20 per kandidat per lipatan)")

    # ---- bootstrap berpasangan vs B5 pada kasus yang sama ----
    print("\nbootstrap disiapkan terpisah oleh task4_bandingkan.py")
    durasi = time.perf_counter() - t0

    keluaran = {
        "task": "Task 4 EASE",
        "python_env": sys.executable, "numpy": np.__version__,
        "seed_target": SEED_TARGET, "k": K, "n_lipatan": N_LIPATAN,
        "grid_lambda": list(GRID_LAMBDA), "n_blok_tuning": N_BLOK_TUNING,
        "per_lipatan": per_lipatan,
        "rata_rata_HR@5": rata, "sd_HR@5": sd, "rata_rata_P@5": rata_p5,
        "b5_rata_rata": B5_RATA_RATA, "selisih_vs_B5": selisih,
        "n_eval_tuning_total": n_eval_total,
        "durasi_detik": round(durasi, 2),
    }
    tanpa = {k: v for k, v in keluaran.items() if k != "durasi_detik"}
    keluaran["sha256_tanpa_durasi"] = hashlib.sha256(
        json.dumps(tanpa, sort_keys=True, ensure_ascii=False, default=str)
        .encode("utf-8")).hexdigest()
    f = _MDL / "hasil_task4_ease.json"
    f.write_text(json.dumps(keluaran, indent=2, ensure_ascii=False, default=str),
                 encoding="utf-8")
    print(f"\nkeluaran: {f.name}")
    print(f"sha256: {keluaran['sha256_tanpa_durasi']}")
    print(f"durasi: {durasi:.1f} detik")


if __name__ == "__main__":
    main()
