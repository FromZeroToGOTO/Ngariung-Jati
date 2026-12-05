"""Apriori dari nol (tanpa mlxtend) untuk aturan asosiasi menu.

KENAPA DITULIS SENDIRI
``mlxtend`` tidak terpasang di lingkungan ini dan tidak boleh dipasang, jadi
pencarian itemset frekuen dan pembangkitan aturan dikerjakan di sini.

ALGORITMA
Apriori kanonik, level-per-level:

1. ``L1`` = menu dengan dukungan >= ambang.
2. Untuk ``k = 2..max_len``: bentuk kandidat ``C_k`` dengan *join* dua itemset
   ``L_{k-1}`` yang berbagi awalan ``k-2`` item, lalu *prune* kandidat yang
   punya subset ``(k-1)``-item tidak frekuen (sifat *downward closure*).
3. Hitung dukungan tiap kandidat dan simpan yang lolos ambang sebagai ``L_k``.

PENGHITUNGAN DUKUNGAN
Dukungan dihitung dengan matriks boolean ``(n_keranjang x n_menu)`` di NumPy,
bukan dengan mengulang himpunan Python. Untuk level 3 caranya: irisan kolom
pasangan frekuen dijadikan seleksi baris, lalu ``sum`` atas kolom sekali jalan.
Ini TIDAK mengubah algoritma -- kandidat tetap dibentuk lewat join+prune dan
setiap kandidat tetap diuji dukungannya satu per satu. Yang dihemat hanya
konstanta per-iterasi Python.

KONSERKUEN TUNGGAL
Setiap aturan yang dihasilkan punya tepat satu menu di sisi konsekuen, karena
hanya bentuk itulah yang dipakai untuk memberi peringkat satu menu kandidat.
Untuk itemset berukuran ``k``, semua ``k`` kemungkinan konsekuen tunggal
diperiksa.

DUKUNGAN MINIMUM
``min_support`` adalah fraksi keranjang (0..1). Ambang hitung dibulatkan ke atas
dengan ``ceil`` dan minimal 1, supaya ``min_support`` sangat kecil tidak berarti
"semua itemset lolos".
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Iterable, Sequence

import numpy as np

#: Batas panjang itemset bawaan. Pasangan (2) cukup untuk kebanyakan keranjang,
#: tiga-serangkai (3) menangkap pola "nasi + lauk + sambel" yang khas warung.
MAKS_LEN_BAKU = 2


@dataclass(frozen=True)
class _Matriks:
    """Matriks kehadiran menu per keranjang plus indeks kolomnya."""

    data: np.ndarray          # (n_keranjang, n_menu) bool
    menu_id: tuple[str, ...]  # label kolom
    posisi: dict[str, int]    # menu_id -> indeks kolom


def _bangun_matriks(keranjang: Sequence[set[str]]) -> _Matriks:
    """Ubah daftar keranjang menjadi matriks boolean kehadiran menu."""
    semua: set[str] = set()
    for isi in keranjang:
        semua.update(isi)
    menu_id = tuple(sorted(semua))
    posisi = {m: i for i, m in enumerate(menu_id)}
    data = np.zeros((len(keranjang), len(menu_id)), dtype=bool)
    for baris, isi in enumerate(keranjang):
        for m in isi:
            data[baris, posisi[m]] = True
    return _Matriks(data=data, menu_id=menu_id, posisi=posisi)


def _ambang_hitung(min_support: float, n: int) -> int:
    """Ubah ``min_support`` (fraksi) menjadi jumlah keranjang minimum."""
    if not 0.0 <= min_support <= 1.0:
        raise ValueError(f"min_support harus di 0..1, bukan {min_support!r}")
    return max(1, math.ceil(min_support * n))


def cari_itemset_frekuen(
    keranjang_latih: Sequence[set[str]],
    min_support: float,
    max_len: int = MAKS_LEN_BAKU,
) -> dict[frozenset[str], int]:
    """Cari semua itemset frekuen sampai ``max_len`` item (Apriori).

    Args:
        keranjang_latih: keranjang dari porsi LATIH saja.
        min_support: fraksi keranjang minimum (0..1).
        max_len: panjang itemset maksimum.

    Returns:
        ``{itemset: jumlah_keranjang_pendukung}``. Itemset berukuran 1 selalu
        ikut bila lolos ambang, karena dukungannya dipakai sebagai penyebut
        confidence dan lift.
    """
    if max_len < 1:
        raise ValueError("max_len harus >= 1")

    M = _bangun_matriks(keranjang_latih)
    n = M.data.shape[0]
    if n == 0:
        return {}
    ambang = _ambang_hitung(min_support, n)

    # --- L1 -----------------------------------------------------------------
    dukung_kolom = M.data.sum(axis=0)
    kolom_frekuen = [j for j in range(len(M.menu_id)) if dukung_kolom[j] >= ambang]
    hasil: dict[frozenset[str], int] = {
        frozenset([M.menu_id[j]]): int(dukung_kolom[j]) for j in kolom_frekuen
    }
    if max_len < 2 or len(kolom_frekuen) < 2:
        return hasil

    # --- L2: join L1 dengan L1, tanpa prune (subset-1 selalu frekuen) -------
    sub = M.data[:, kolom_frekuen]
    pasangan_dukung = sub.T.astype(np.int32) @ sub.astype(np.int32)
    L2: list[tuple[int, int]] = []
    for a in range(len(kolom_frekuen)):
        for b in range(a + 1, len(kolom_frekuen)):
            v = int(pasangan_dukung[a, b])
            if v >= ambang:
                ka, kb = kolom_frekuen[a], kolom_frekuen[b]
                hasil[frozenset((M.menu_id[ka], M.menu_id[kb]))] = v
                L2.append((ka, kb))
    if max_len < 3 or not L2:
        return hasil

    # --- L3: join L2 dengan L2 berbagi satu item, lalu prune subset ---------
    # Himpunan pasangan frekuen dipakai untuk uji prune: setiap subset
    # berukuran 2 dari kandidat tripel WAJIB ada di sini (downward closure).
    pasangan_frekuen = {frozenset((M.menu_id[a], M.menu_id[b])) for a, b in L2}
    for ka, kb in L2:
        # Seleksi baris yang memuat kedua item; kolom yang sering ikut = kandidat.
        seleksi = M.data[:, ka] & M.data[:, kb]
        hitung = M.data[seleksi].sum(axis=0)
        for kc in kolom_frekuen:
            if kc <= kb:
                continue
            v = int(hitung[kc])
            if v < ambang:
                continue
            mc = M.menu_id[kc]
            # PRUNE: dua subset lain harus frekuen.
            if frozenset((M.menu_id[ka], mc)) not in pasangan_frekuen:
                continue
            if frozenset((M.menu_id[kb], mc)) not in pasangan_frekuen:
                continue
            hasil[frozenset((M.menu_id[ka], M.menu_id[kb], mc))] = v
    return hasil


def cari_aturan_itemset(
    keranjang_latih: Sequence[set[str]],
    min_support: float,
    min_confidence: float,
    max_len: int = MAKS_LEN_BAKU,
) -> list[dict]:
    """Bangkitkan aturan asosiasi ber-konsekuen tunggal.

    Tiap aturan punya bentuk ``anteseden -> konsekuen`` dengan ``konsekuen``
    satu ``menu_id``.

    Args:
        keranjang_latih: keranjang dari porsi LATIH saja.
        min_support: fraksi keranjang minimum untuk itemset.
        min_confidence: ``support(itemset) / support(anteseden)`` minimum.
        max_len: panjang itemset maksimum.

    Returns:
        List dict dengan kunci wajib ``anteseden`` (``set[str]``), ``konsekuen``
        (``str``), ``support`` (float), ``confidence`` (float), ``lift``
        (float), ditambah ``kekuatan`` (float, cosine) yang dipakai
        :mod:`hibrida` saat menjumlahkan bukti dari beberapa item keranjang.

        ``kekuatan`` = ``support(itemset) / sqrt(support(ante) *
        support(kons))``. Dipilih karena cosine tidak meledak pada menu populer
        seperti lift, sehingga skor dari beberapa item keranjang bisa
        dijumlahkan tanpa didominasi satu pasangan.
    """
    itemset = cari_itemset_frekuen(keranjang_latih, min_support, max_len)
    n = len(keranjang_latih)
    if n == 0 or not itemset:
        return []

    aturan: list[dict] = []
    for isi, dukung in itemset.items():
        if len(isi) < 2:
            continue
        for konsekuen in isi:
            anteseden = isi - {konsekuen}
            dukung_ante = itemset.get(anteseden)
            if not dukung_ante:
                continue
            dukung_kons = itemset.get(frozenset([konsekuen]))
            if not dukung_kons:
                continue
            confidence = dukung / dukung_ante
            if confidence < min_confidence:
                continue
            lift = (dukung / n) / ((dukung_ante / n) * (dukung_kons / n))
            aturan.append(
                {
                    "anteseden": set(anteseden),
                    "konsekuen": konsekuen,
                    "support": dukung / n,
                    "confidence": confidence,
                    "lift": lift,
                    "kekuatan": dukung / math.sqrt(dukung_ante * dukung_kons),
                }
            )

    # Urutan deterministik: paling kuat dulu, lalu id menaik.
    aturan.sort(key=lambda a: (-a["kekuatan"], a["konsekuen"], tuple(sorted(a["anteseden"]))))
    return aturan


def indeks_anteseden(aturan: Iterable[dict]) -> dict[frozenset[str], list[tuple[str, float]]]:
    """Kelompokkan aturan per anteseden untuk pencarian O(1) saat inferensi.

    Returns:
        ``{frozenset(anteseden): [(konsekuen, kekuatan), ...]}``.
    """
    idx: dict[frozenset[str], list[tuple[str, float]]] = {}
    for a in aturan:
        idx.setdefault(frozenset(a["anteseden"]), []).append(
            (a["konsekuen"], a["kekuatan"])
        )
    return idx


if __name__ == "__main__":
    import time
    import sys

    sys.path.insert(0, str(__import__("pathlib").Path(__file__).resolve().parent.parent))
    import muat, belah  # noqa: E402

    ker, meta = muat.muat_keranjang_dengan_meta()
    i_latih, _ = belah.belah_80_20_indeks(ker, meta, seed=42)
    k_latih = [ker[i] for i in i_latih]
    for ms in (0.005, 0.01, 0.02):
        for ml in (2, 3):
            t0 = time.perf_counter()
            it = cari_itemset_frekuen(k_latih, ms, ml)
            t1 = time.perf_counter()
            at = cari_aturan_itemset(k_latih, ms, 0.1, ml)
            t2 = time.perf_counter()
            print(f"ms={ms} max_len={ml}: itemset={len(it)} aturan={len(at)} "
                  f"itemset={1000*(t1-t0):.0f}ms aturan={1000*(t2-t1):.0f}ms")
