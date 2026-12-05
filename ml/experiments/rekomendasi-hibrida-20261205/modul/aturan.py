"""Aturan penyaringan saran menu (keputusan user P1=A).

ATURAN BISNIS (P1=A)
--------------------
1. Kandidat yang SUDAH ADA di keranjang selalu dibuang -- tidak ada gunanya
   menyarankan menu yang baru saja dipesan.
2. Menu kategori ``minuman`` HANYA boleh disarankan bila keranjang BELUM punya
   minuman sama sekali. Bila keranjang sudah punya minuman, semua minuman
   dibuang dari kandidat.
3. Bila keranjang BELUM punya ``makanan``, saran WAJIB makanan -- hanya
   kategori ``makanan`` yang lolos.
4. Kategori lain (``sambel``, ``cemilan``, ``aneka_gorengan``) diperlakukan
   sebagai pelengkap: boleh disarankan selama syarat (2) dan (3) terpenuhi.
   Sambel/gorengan/cemilan bukan "makanan" pada aturan (3), jadi bila keranjang
   belum punya makanan, kategori ini ikut tersaring keluar.

Modul ini sengaja dibuat kecil dan mandiri supaya aturan mudah ditemukan dan
diubah saat user mengubah keputusan P1.
"""

from __future__ import annotations

MINUMAN = "minuman"
MAKANAN = "makanan"

#: Label yang dipakai di laporan / UI.
NAMA_ATURAN = "P1=A: minuman hanya bila keranjang belum berisi minuman"


def kategori(menu_id: str, menu: dict[str, dict]) -> str:
    """Kategori sebuah menu; string kosong bila id tidak dikenal."""
    baris = menu.get(menu_id)
    return (baris or {}).get("kategori", "") or ""


def adalah_minuman(menu_id: str, menu: dict[str, dict]) -> bool:
    """True bila ``menu_id`` berkategori ``minuman``."""
    return kategori(menu_id, menu) == MINUMAN


def adalah_makanan(menu_id: str, menu: dict[str, dict]) -> bool:
    """True bila ``menu_id`` berkategori ``makanan``.

    Perhatikan: ``sambel``, ``cemilan`` dan ``aneka_gorengan`` BUKAN makanan
    menurut definisi ini -- mereka pelengkap.
    """
    return kategori(menu_id, menu) == MAKANAN


def keranjang_punya_minuman(keranjang: set[str], menu: dict[str, dict]) -> bool:
    """True bila keranjang sudah berisi minimal satu minuman."""
    return any(adalah_minuman(m, menu) for m in keranjang)


def keranjang_punya_makanan(keranjang: set[str], menu: dict[str, dict]) -> bool:
    """True bila keranjang sudah berisi minimal satu makanan."""
    return any(adalah_makanan(m, menu) for m in keranjang)


def boleh_disarankan(kandidat_id: str, keranjang: set[str], menu: dict[str, dict]) -> bool:
    """Terapkan P1=A untuk satu kandidat.

    Args:
        kandidat_id: menu_id yang diusulkan.
        keranjang: himpunan menu_id yang sudah ada di keranjang.
        menu: peta ``{menu_id: baris menu}``.

    Returns:
        True bila kandidat lolos aturan.
    """
    if kandidat_id in keranjang:
        return False
    if kandidat_id not in menu:
        return False

    punya_minuman = keranjang_punya_minuman(keranjang, menu)
    punya_makanan = keranjang_punya_makanan(keranjang, menu)

    if adalah_minuman(kandidat_id, menu) and punya_minuman:
        return False
    if not punya_makanan and not adalah_makanan(kandidat_id, menu):
        return False
    return True


def saring(
    kandidat: list[str], keranjang: set[str], menu: dict[str, dict]
) -> list[str]:
    """Saring daftar kandidat menurut P1=A, urutan asli dipertahankan.

    Duplikat di dalam ``kandidat`` juga dibuang (yang pertama menang).
    """
    hasil: list[str] = []
    dilihat: set[str] = set()
    for cid in kandidat:
        if cid in dilihat:
            continue
        dilihat.add(cid)
        if boleh_disarankan(cid, keranjang, menu):
            hasil.append(cid)
    return hasil


def ringkas_keranjang(keranjang: set[str], menu: dict[str, dict]) -> dict:
    """Diagnostik: jumlah makanan/minuman/pelengkap dalam sebuah keranjang."""
    n_min = sum(1 for m in keranjang if adalah_minuman(m, menu))
    n_mak = sum(1 for m in keranjang if adalah_makanan(m, menu))
    return {
        "ukuran": len(keranjang),
        "minuman": n_min,
        "makanan": n_mak,
        "pelengkap": len(keranjang) - n_min - n_mak,
    }
