"""evaluasi_v2.py: metrik untuk protokol v2.

Tiga kelompok fungsi:

1. Menyembunyikan target.
   ``loo_satu_target`` untuk kesinambungan dengan laporan lama (satu target
   acak per keranjang).
   ``holdout_multi_target`` sesuai PRA_REGISTRASI (sembunyikan
   max(2, round(0,3 x ukuran keranjang)) item, konteks = sisanya).

2. Metrik @K: Hit Rate, Precision, Recall, NDCG. Keempatnya menerima daftar
   saran per keranjang dan daftar himpunan target per keranjang.

3. Perincian: per peran target (makanan/minuman/lainnya) dan per tipe hari.

Semua keacakan lewat ``numpy.random.default_rng(seed)`` dan seed dicatat di
keluaran.

Catatan penting soal Precision@K pada protokol multi-target: penyebutnya
``min(K, |target|)``, sedangkan pada leave-one-out satu target penyebutnya K
sehingga P@K = HR@K / K secara eksak. Kedua definisi dilaporkan terpisah dan
tidak boleh dicampur.
"""

from __future__ import annotations

import math
import pathlib
import sys

import numpy as np
import pandas as pd

_AKAR = pathlib.Path(__file__).resolve().parent.parent
if str(_AKAR) not in sys.path:
    sys.path.insert(0, str(_AKAR))

import muat  # noqa: E402

#: Seed baku untuk penyembunyian target.
SEED_BAKU = 42

#: Ambang minimal item tersembunyi pada protokol multi-target.
MIN_TERSEMBUNYI = 2

#: Fraksi item yang disembunyikan pada protokol multi-target.
FRAKSI_TERSEMBUNYI = 0.3


# ---------------------------------------------------------------------------
# 1. penyembunyian target
# ---------------------------------------------------------------------------
def _ukuran_tersembunyi(n: int) -> int:
    """max(2, round(0,3 x n)) sesuai PRA_REGISTRASI."""
    return max(MIN_TERSEMBUNYI, int(round(FRAKSI_TERSEMBUNYI * n)))


def loo_satu_target(
    items: list[frozenset], seed: int = SEED_BAKU
) -> tuple[list[set], list[set], np.ndarray]:
    """Satu target acak per keranjang (protokol lama, untuk kesinambungan).

    Args:
        items: daftar frozenset menu_id per keranjang.
        seed: seed RNG.

    Returns:
        ``(konteks, target_set, indeks)`` untuk keranjang berukuran >= 2.
        ``target_set[i]`` selalu berisi tepat satu menu_id.
    """
    if not items:
        raise ValueError("items kosong")
    rng = np.random.default_rng(seed)
    konteks, target_set, indeks = [], [], []
    for i, isi in enumerate(items):
        if len(isi) < 2:
            continue
        urut = sorted(isi)
        t = urut[int(rng.integers(0, len(urut)))]
        konteks.append(set(urut) - {t})
        target_set.append({t})
        indeks.append(i)
    if not konteks:
        raise ValueError("tidak ada keranjang berukuran >= 2")
    return konteks, target_set, np.asarray(indeks, dtype=int)


def holdout_multi_target(
    items: list[frozenset], seed: int = SEED_BAKU, ukuran: list[int] | None = None
) -> tuple[list[set], list[set], np.ndarray]:
    """Sembunyikan max(2, round(0,3 x ukuran)) item per keranjang.

    Keranjang berukuran 1 dilewati: tidak ada item yang bisa disembunyikan.
    Keranjang berukuran 2 DISERTAKAN dengan konteks kosong (cold start), sesuai
    keputusan pemilik proyek di PRA_REGISTRASI catatan 3.

    Args:
        items: daftar frozenset menu_id per keranjang.
        seed: seed RNG.
        ukuran: diabaikan; dipertahankan supaya tanda tangan seragam.

    Returns:
        ``(konteks, target_set, indeks)``. ``target_set[i]`` boleh berisi 2 item
        atau lebih.
    """
    if not items:
        raise ValueError("items kosong")
    rng = np.random.default_rng(seed)
    konteks, target_set, indeks = [], [], []
    for i, isi in enumerate(items):
        if len(isi) < 2:
            continue
        urut = sorted(isi)
        k = min(len(urut), _ukuran_tersembunyi(len(urut)))
        pilih = rng.choice(len(urut), size=k, replace=False)
        t = {urut[j] for j in pilih}
        konteks.append(set(urut) - t)
        target_set.append(t)
        indeks.append(i)
    if not konteks:
        raise ValueError("tidak ada keranjang berukuran >= 2")
    return konteks, target_set, np.asarray(indeks, dtype=int)


# ---------------------------------------------------------------------------
# 2. metrik @K
# ---------------------------------------------------------------------------
def _potong(saran: list[str], k: int) -> list[str]:
    """Ambil K saran pertama, buang duplikat dengan urutan dipertahankan.

    Duplikat dibuang karena sistem tidak boleh memperoleh nilai lebih dengan
    menyebut menu yang sama dua kali.
    """
    if k < 1:
        raise ValueError(f"k harus >= 1, bukan {k!r}")
    hasil: list[str] = []
    dilihat: set[str] = set()
    for cid in saran:
        if cid in dilihat:
            continue
        dilihat.add(cid)
        hasil.append(cid)
        if len(hasil) >= k:
            break
    return hasil


def hit_rate(saran: list[list[str]], target: list[set], k: int) -> float:
    """Fraksi keranjang dengan minimal SATU target di top-K."""
    if len(saran) != len(target):
        raise ValueError(f"panjang tidak cocok: {len(saran)} vs {len(target)}")
    if not saran:
        raise ValueError("saran kosong")
    kena = sum(1 for s, t in zip(saran, target) if set(_potong(s, k)) & t)
    return kena / len(saran)


def precision(saran: list[list[str]], target: list[set], k: int) -> float:
    """Rata-rata |saran[:k] & target| / K, penyebut SELALU K.

    Penyebut K (bukan ``min(K, jumlah saran)`` dan bukan ``min(K, |target|)``)
    adalah konvensi proyek sejak evaluasi lama: konservatif dan adil antar
    sistem, karena keranjang yang hanya menerima sedikit saran tidak memperoleh
    nilai lebih.

    Konsekuensi yang harus dibaca sebelum membandingkan angka:
    pada leave-one-out satu target, P@K = HR@K / K secara eksak, sehingga
    keduanya bukan dua bukti terpisah. Pada protokol multi-target, P@K maksimum
    ``min(K, |target|) / K``, jadi angka P@5 akan tampak kecil sekalipun semua
    target tertangkap. Gunakan Recall@K untuk membaca kelengkapan.
    """
    if len(saran) != len(target):
        raise ValueError(f"panjang tidak cocok: {len(saran)} vs {len(target)}")
    if not saran:
        raise ValueError("saran kosong")
    total = 0.0
    for s, t in zip(saran, target):
        if not t:
            raise ValueError("ada target kosong")
        total += len(set(_potong(s, k)) & t) / k
    return total / len(saran)


def recall(saran: list[list[str]], target: list[set], k: int) -> float:
    """Rata-rata |saran[:k] & target| / |target|."""
    if len(saran) != len(target):
        raise ValueError(f"panjang tidak cocok: {len(saran)} vs {len(target)}")
    if not saran:
        raise ValueError("saran kosong")
    total = 0.0
    for s, t in zip(saran, target):
        if not t:
            raise ValueError("ada target kosong")
        total += len(set(_potong(s, k)) & t) / len(t)
    return total / len(saran)


def ndcg(saran: list[list[str]], target: list[set], k: int) -> float:
    """NDCG@K dengan relevansi biner dan IDCG dihitung dari jumlah target.

    ``DCG = sum_{i=1..k} rel_i / log2(i+1)``, ``IDCG = sum_{i=1..min(k,|target|)}
    1 / log2(i+1)``. Bila target lebih banyak dari k, NDCG maksimum < 1; itu
    disengaja supaya angka tidak menyesatkan pada protokol multi-target.
    """
    if len(saran) != len(target):
        raise ValueError(f"panjang tidak cocok: {len(saran)} vs {len(target)}")
    if not saran:
        raise ValueError("saran kosong")
    total = 0.0
    for s, t in zip(saran, target):
        if not t:
            raise ValueError("ada target kosong")
        dcg = 0.0
        for i, cid in enumerate(_potong(s, k)):
            if cid in t:
                dcg += 1.0 / math.log2(i + 2)
        ideal = sum(1.0 / math.log2(i + 2) for i in range(min(k, len(t))))
        total += dcg / ideal if ideal > 0 else 0.0
    return total / len(saran)


#: K yang dilaporkan.
K_UTAMA = 5
K_SEMUA = (1, 3, 5)


def ringkas_metrik(
    saran: list[list[str]], target: list[set], nama: str = ""
) -> dict:
    """Semua metrik sekaligus untuk satu sistem pada satu lipatan."""
    hasil = {"sistem": nama, "n": len(saran)}
    for k in K_SEMUA:
        hasil[f"HR@{k}"] = hit_rate(saran, target, k)
    for k in K_SEMUA:
        hasil[f"P@{k}"] = precision(saran, target, k)
        hasil[f"R@{k}"] = recall(saran, target, k)
        hasil[f"NDCG@{k}"] = ndcg(saran, target, k)
    return hasil


# ---------------------------------------------------------------------------
# 3. perincian
# ---------------------------------------------------------------------------
def peran_target(menu_id: str, menu: dict[str, dict]) -> str:
    """Peran menu untuk pelaporan: makanan, minuman, atau lainnya."""
    baris = menu.get(menu_id) or {}
    kat = str(baris.get("kategori", "")).strip().lower()
    if kat == "minuman":
        return "minuman"
    if kat == "makanan":
        return "makanan"
    return "lainnya"


def rincian_per_peran(
    saran: list[list[str]],
    target: list[set],
    menu: dict[str, dict],
    k: int = K_UTAMA,
) -> list[dict]:
    """HR@k dipecah menurut peran target.

    Satu keranjang dihitung pada peran target UTAMA-nya (target pertama menurut
    urutan abjad), supaya partisinya menjumlah tepat ke total dan tidak ada
    keranjang yang dihitung dua kali.
    """
    if len(saran) != len(target):
        raise ValueError(f"panjang tidak cocok: {len(saran)} vs {len(target)}")
    kelompok: dict[str, list[int]] = {}
    for i, t in enumerate(target):
        if not t:
            raise ValueError("ada target kosong")
        peran = peran_target(sorted(t)[0], menu)
        kelompok.setdefault(peran, []).append(i)
    hasil = []
    for peran in ("makanan", "minuman", "lainnya"):
        idx = kelompok.get(peran, [])
        if not idx:
            hasil.append({"peran": peran, "n": 0, f"HR@{k}": float("nan")})
            continue
        kena = sum(1 for i in idx if set(_potong(saran[i], k)) & target[i])
        hasil.append({"peran": peran, "n": len(idx), f"HR@{k}": kena / len(idx)})
    total_n = sum(h["n"] for h in hasil)
    if total_n != len(target):
        raise ValueError(f"partisi peran tidak menjumlah: {total_n} vs {len(target)}")
    return hasil


def rincian_per_tipe_hari(
    saran: list[list[str]],
    target: list[set],
    tipe_hari: list[str],
    k: int = K_UTAMA,
) -> list[dict]:
    """HR@k dipecah menurut tipe hari kunjungan."""
    if not (len(saran) == len(target) == len(tipe_hari)):
        raise ValueError(
            f"panjang tidak cocok: {len(saran)}, {len(target)}, {len(tipe_hari)}"
        )
    kelompok: dict[str, list[int]] = {}
    for i, tp in enumerate(tipe_hari):
        kelompok.setdefault(tp, []).append(i)
    hasil = []
    for tp in sorted(kelompok):
        idx = kelompok[tp]
        kena = sum(1 for i in idx if set(_potong(saran[i], k)) & target[i])
        hasil.append({"tipe_hari": tp, "n": len(idx), f"HR@{k}": kena / len(idx)})
    if sum(h["n"] for h in hasil) != len(target):
        raise ValueError("partisi tipe hari tidak menjumlah")
    return hasil


def main() -> None:
    import data_v2
    import bagi_waktu

    menu = muat.muat_menu()
    df = data_v2.muat_unit()
    hari = sorted(df["tanggal"].unique().tolist())
    n_hold = int(round(len(hari) * 0.2))
    df_dev = df.loc[df["tanggal"].isin(hari[:-n_hold])].copy()

    print("=== evaluasi_v2: uji kewajaran metrik ===")
    lap = bagi_waktu.lipatan_berurutan(df_dev, n=5, embargo_hari=1)[0]
    items = lap["df_uji"]["items"].tolist()

    kon_loo, tgt_loo, idx = loo_satu_target(items, seed=SEED_BAKU)
    kon_mul, tgt_mul, idx2 = holdout_multi_target(items, seed=SEED_BAKU)
    print(f"\nloo_satu_target     : {len(kon_loo):,} kasus dari {len(items):,} keranjang")
    print(f"holdout_multi_target: {len(kon_mul):,} kasus dari {len(items):,} keranjang")
    print(f"  keranjang ukuran 1 dilewati: {len(items)-len(kon_loo):,}")
    print(f"  konteks kosong (cold start): "
          f"{sum(1 for c in kon_mul if len(c)==0):,}")

    # --- uji metrik pada sistem tiruan yang diketahui perilakunya -----------
    sempurna = [sorted(t) + [m for m in ("M01","M02","M03","M04","M05") if m not in t]
                for t in tgt_mul]
    kosong = [["M01"] for _ in tgt_mul]
    print("\n--- sistem tiruan, protokol multi-target ---")
    print(f"{'sistem':>18} {'HR@5':>10} {'P@5':>10} {'R@5':>10} {'NDCG@5':>10}")
    for nm, s in (("sempurna", sempurna), ("kosong", kosong)):
        r = ringkas_metrik(s, tgt_mul, nm)
        print(f"{nm:>18} {r['HR@5']:>10.6f} {r['P@5']:>10.6f} "
              f"{r['R@5']:>10.6f} {r['NDCG@5']:>10.6f}")

    print("\n--- sistem tiruan, leave-one-out satu target ---")
    sempurna1 = [sorted(t) + [m for m in ("M01","M02","M03","M04","M05") if m not in t]
                 for t in tgt_loo]
    for nm, s in (("sempurna", sempurna1), ("kosong", [["M01"] for _ in tgt_loo])):
        r = ringkas_metrik(s, tgt_loo, nm)
        print(f"{nm:>18} {r['HR@5']:>10.6f} {r['P@5']:>10.6f}")
    print("  catatan: pada satu target, P@5 harus = HR@5/5")
    r = ringkas_metrik(sempurna1, tgt_loo)
    print(f"  cek: HR@5/5 = {r['HR@5']/5:.6f} vs P@5 = {r['P@5']:.6f}")

    print("\n--- rincian per peran target (sistem kosong, multi-target) ---")
    tipe = lap["df_uji"]["tipe_hari"].tolist()
    for row in rincian_per_peran(kosong, tgt_mul, menu):
        print(f"  {row['peran']:>10}: n={row['n']:>5,} HR@5={row['HR@5']:.6f}")
    tipe_uji = [tipe[i] for i in idx2]
    print("\n--- rincian per tipe hari (sistem kosong, multi-target) ---")
    for row in rincian_per_tipe_hari(kosong, tgt_mul, tipe_uji):
        print(f"  {row['tipe_hari']:>14}: n={row['n']:>5,} HR@5={row['HR@5']:.6f}")

    print(f"\nseed dipakai: loo={SEED_BAKU}, multi={SEED_BAKU}")


if __name__ == "__main__":
    main()
