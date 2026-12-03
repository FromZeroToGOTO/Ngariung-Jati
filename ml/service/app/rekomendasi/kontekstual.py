"""Aturan kontekstual: komponen skor tambahan di atas popularitas dan asosiasi.

Empat komponen, semuanya mengembalikan float >= 0 yang sudah dinormalkan ke
rentang 0..1 supaya bisa dijumlahkan dengan bobot yang sebanding:

``skor_cepat_saji``
    Menu kelas ``cepat`` dipromosikan saat dapur sedang sibuk. Gagasannya:
    ketika antrean panjang, saran yang cepat selesai lebih berguna.

``skor_preferensi``
    Menu yang tagnya beririsan dengan preferensi pengguna dipromosikan.
    Kekuatannya sebanding dengan fraksi tag menu yang cocok, supaya menu yang
    seluruhnya cocok mengalahkan menu yang hanya satu tagnya cocok.

``skor_andalan``
    Menu bertanda ``andalan`` (hanya Bakakak Ayam Kampung) dipromosikan.

``skor_paket_grup``
    Menu yang melengkapi paket grup yang sudah setengah ada di keranjang.
    Paketnya berasal dari dua sumber: paket tetap backend
    (``PAKET_BAKAKAK``) dan paket yang benar-benar muncul di data latih
    (tiga-serangkai berdukungan tinggi dari aturan asosiasi).

CATATAN PENTING SOAL ``preferensi``
Data transaksi tidak merekam preferensi pelanggan, sehingga komponen ini
TIDAK BISA dievaluasi secara offline. Saat evaluasi, ``konteks['preferensi']``
diisi daftar kosong dan komponennya bernilai 0 untuk semua kandidat -- jadi ia
tidak mempengaruhi peringkat sama sekali. Fiturnya tetap ada dan teruji satuannya,
karena kontrak API memang mengirim ``preferensi`` (lihat
``rekomendasi.service.js``); yang tidak ada hanyalah data untuk mengukurnya.
"""

from __future__ import annotations

#: Nama paket grup dari backend, ``api/src/services/rekomendasi.service.js:20``.
#: Nilainya adalah ``menu_id`` di ``menu.csv``, dipetakan lewat kolom ``nama``:
#: Nasi=M01, Sambel Terasi=S01, Karedok=M23.
PAKET_BAKAKAK: tuple[str, ...] = ("M01", "S01", "M23")

#: Menu yang memicu paket grup di backend ("kalau ada Bakakak di keranjang").
PEMICU_PAKET_BAKAKAK = "M03"

#: Dukungan minimum sebuah tiga-serangkai agar dianggap "paket grup yang
#: dikenal" saat memakai aturan hasil latih. 0.05 = muncul di >= 5% keranjang;
#: di bawah itu polanya terlalu jarang untuk disebut paket.
MIN_SUPPORT_PAKET = 0.05

BOBOT_KELAS_CEPAT = "cepat"


def skor_cepat_saji(
    menu_id: str, menu: dict[str, dict], beban_dapur, ambang: float
) -> float:
    """1.0 bila menu kelas ``cepat`` dan beban dapur mencapai ``ambang``.

    Args:
        menu_id: kandidat.
        menu: peta ``{menu_id: baris menu}``.
        beban_dapur: beban dapur saat ini (int/float) atau ``None`` bila tak
            diketahui. ``None`` berarti gerbang tertutup.
        ambang: ambang beban; di bawahnya tidak ada promosi.

    Returns:
        1.0 atau 0.0 (sengaja biner: satu-satunya yang bisa dijustifikasi dari
        data adalah "sedang sibuk" vs "tidak", bukan gradasi).
    """
    if beban_dapur is None or ambang is None:
        return 0.0
    if float(beban_dapur) < float(ambang):
        return 0.0
    baris = menu.get(menu_id) or {}
    return 1.0 if baris.get("kelas_masak") == BOBOT_KELAS_CEPAT else 0.0


def normalkan_tag(nilai) -> list[str]:
    """Ubah tag dari bentuk apa pun menjadi daftar tag bersih.

    Menerima dua bentuk yang benar-benar muncul di proyek ini:

    - string bertitik koma, bentuk `menu.csv`: ``'utama;ikan;bakar'``
    - list/tuple tag, bentuk payload backend ``menu_tersedia``: ``['utama','ikan']``

    Kenapa perlu: implementasi lama memakai ``str(tag).split(";")``. Itu BENAR untuk
    string, tetapi pada list menghasilkan ``["['utama', 'ikan']"]`` sehingga tidak
    pernah cocok dengan preferensi. Kegagalannya sunyi: skor 0 untuk semua kandidat,
    peringkat tidak berubah, tidak ada error.

    Raises:
        ValueError: bila tipe tidak dikenal atau list memuat bukan string.
    """
    if nilai is None:
        return []
    if isinstance(nilai, str):
        return [t.strip() for t in nilai.split(";") if t.strip()]
    if isinstance(nilai, (list, tuple)):
        keluar: list[str] = []
        for t in nilai:
            if not isinstance(t, str):
                raise ValueError(
                    f"tag di dalam list harus string, bukan {type(t).__name__}: {t!r}"
                )
            if t.strip():
                keluar.append(t.strip())
        return keluar
    raise ValueError(
        f"tag bertipe tidak dikenal: {type(nilai).__name__} ({nilai!r})"
    )


def skor_preferensi(
    menu_id: str, menu: dict[str, dict], preferensi
) -> float:
    """Fraksi tag menu yang beririsan dengan ``preferensi`` (0..1).

    Args:
        menu_id: kandidat.
        menu: peta menu.
        preferensi: iterable tag yang diinginkan, mis. ``["pedas", "sayur"]``.
            Kosong/None -> 0.0 untuk semua kandidat.

    ``tag`` boleh berupa string bertitik koma (bentuk menu.csv) atau list
    (bentuk payload backend); lihat :func:`normalkan_tag`.

    Returns:
        ``|tag_menu & preferensi| / |tag_menu|``, atau 0.0.
    """
    if not preferensi:
        return 0.0
    baris = menu.get(menu_id) or {}
    tag = set(normalkan_tag(baris.get("tag")))
    if not tag:
        return 0.0
    ingin = {str(t).strip() for t in preferensi if str(t).strip()}
    if not ingin:
        return 0.0
    return len(tag & ingin) / len(tag)


def skor_andalan(menu_id: str, menu: dict[str, dict]) -> float:
    """1.0 bila menu ditandai ``andalan``, selain itu 0.0."""
    baris = menu.get(menu_id) or {}
    return 1.0 if str(baris.get("andalan", "")).strip().lower() == "true" else 0.0


def daftar_paket(aturan_itemset) -> list[frozenset[str]]:
    """Kumpulan paket grup yang dikenal.

    Sumber pertama paket tetap backend (``PAKET_BAKAKAK``), sumber kedua
    tiga-serangkai berdukungan tinggi dari aturan hasil latih. Paket backend
    selalu ikut walau datanya jarang, karena itu keputusan bisnis yang sudah
    tertulis di kode produksi.

    Args:
        aturan_itemset: list aturan dari :func:`apriori.cari_aturan_itemset`.

    Returns:
        List ``frozenset`` berisi 2-3 ``menu_id``. Deterministik dan tanpa
        duplikat.
    """
    paket: list[frozenset[str]] = [frozenset(PAKET_BAKAKAK)]
    terlihat = {paket[0]}
    for a in aturan_itemset or ():
        anteceden = frozenset(a["anteseden"])
        if len(anteceden) != 2:
            continue
        if float(a["support"]) < MIN_SUPPORT_PAKET:
            continue
        grup = anteceden | {a["konsekuen"]}
        if grup in terlihat:
            continue
        terlihat.add(grup)
        paket.append(grup)
    return paket


def skor_paket_grup(
    menu_id: str, keranjang: set[str], aturan_itemset
) -> float:
    """Seberapa lengkap ``menu_id`` melengkapi paket grup yang sudah di keranjang.

    Untuk tiap paket yang memuat ``menu_id`` dan sudah punya minimal satu anggota
    lain di keranjang, skornya ``|paket & keranjang| / |paket|`` -- jadi makin
    banyak bagian paket yang sudah dipesan, makin kuat dorongannya. Skor
    tertinggi dari paket mana pun yang dipakai (bukan dijumlahkan) supaya menu
    yang ikut banyak paket tidak menang hanya karena sering muncul.

    Paket backend punya syarat tambahan sesuai kode produksi: hanya berlaku bila
    keranjang memuat Bakakak (``PEMICU_PAKET_BAKAKAK``).

    Args:
        menu_id: kandidat.
        keranjang: menu yang sudah dipesan.
        aturan_itemset: list aturan hasil latih (boleh kosong).

    Returns:
        float 0..1.
    """
    if menu_id in keranjang:
        return 0.0
    terbaik = 0.0
    for paket in daftar_paket(aturan_itemset):
        if menu_id not in paket:
            continue
        if paket == frozenset(PAKET_BAKAKAK) and PEMICU_PAKET_BAKAKAK not in keranjang:
            continue
        irisan = paket & keranjang
        if not irisan:
            continue
        skor = len(irisan) / len(paket)
        if skor > terbaik:
            terbaik = skor
    return terbaik


#: Komponen kontekstual bawaan, dipakai sebagai penyebut normalisasi.
KOMPONEN_BAKU: tuple[str, ...] = ("cepat_saji", "preferensi", "andalan", "paket")


def skor_kontekstual(
    menu_id: str,
    keranjang: set[str],
    konteks: dict,
    menu: dict[str, dict],
    aturan_itemset,
    ambang_dapur,
    komponen=KOMPONEN_BAKU,
) -> float:
    """Jumlah semua komponen kontekstual, dinormalkan ke 0..1.

    Penyebutnya jumlah komponen yang dikonfigurasi (bukan jumlah komponen yang
    aktif), supaya satu komponen tidak bisa mendominasi hanya karena komponen
    lain kebetulan bernilai 0.

    Args:
        menu_id: kandidat.
        keranjang: menu yang sudah dipesan.
        konteks: ``{'beban_dapur', 'preferensi', ...}``.
        menu: peta menu.
        aturan_itemset: list aturan hasil latih.
        ambang_dapur: ambang beban untuk komponen cepat-saji.
        komponen: komponen yang diaktifkan.

    Returns:
        float 0..1.
    """
    if not komponen:
        return 0.0
    total = 0.0
    if "cepat_saji" in komponen:
        total += skor_cepat_saji(menu_id, menu, konteks.get("beban_dapur"), ambang_dapur)
    if "preferensi" in komponen:
        total += skor_preferensi(menu_id, menu, konteks.get("preferensi"))
    if "andalan" in komponen:
        total += skor_andalan(menu_id, menu)
    if "paket" in komponen:
        total += skor_paket_grup(menu_id, keranjang, aturan_itemset)
    return total / len(komponen)


def saring_tersedia(kandidat, menu: dict[str, dict]) -> list[str]:
    """Buang kandidat yang sedang tidak tersedia, urutan asli dipertahankan.

    Ini pemenuhan kontrak "menyaring menu habis". Pada snapshot data ini seluruh
    53 menu berstatus ``tersedia=true``, jadi penyaringnya aktif tetapi tidak
    mengubah apa pun. Menu bertanda ``sering_habis`` TIDAK dibuang di sini:
    tanda itu probabilitas, bukan status, dan membuangnya akan membuat
    perbandingan dengan baseline tidak adil (M11 ada di daftar baseline).
    """
    return [c for c in kandidat if str((menu.get(c) or {}).get("tersedia", "")).strip().lower() != "false"]


if __name__ == "__main__":
    import sys
    from pathlib import Path

    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    import muat  # noqa: E402

    menu = muat.muat_menu()
    print("PAKET_BAKAKAK ->", [(m, menu[m]["nama"]) for m in PAKET_BAKAKAK])
    print("pemicu      ->", (PEMICU_PAKET_BAKAKAK, menu[PEMICU_PAKET_BAKAKAK]["nama"]))

    print("cepat_saji M01 beban=12 ambang=10:", skor_cepat_saji("M01", menu, 12, 10))
    print("cepat_saji M01 beban=8  ambang=10:", skor_cepat_saji("M01", menu, 8, 10))
    print("cepat_saji M03 beban=12 ambang=10:", skor_cepat_saji("M03", menu, 12, 10))
    print("preferensi M25 ['pedas']:", round(skor_preferensi("M25", menu, ["pedas"]), 4))
    print("preferensi M01 ['pedas']:", round(skor_preferensi("M01", menu, ["pedas"]), 4))
    print("andalan M03:", skor_andalan("M03", menu), "| andalan M01:", skor_andalan("M01", menu))
    print("paket: keranjang {M03} kandidat M01 ->", skor_paket_grup("M01", {"M03"}, []))
    print("paket: keranjang {M03,M01} kandidat S01 ->", skor_paket_grup("S01", {"M03", "M01"}, []))
    print("paket: keranjang {M01} kandidat S01 (tanpa Bakakak) ->", skor_paket_grup("S01", {"M01"}, []))
    print("saring_tersedia:", len(saring_tersedia(sorted(menu), menu)), "dari", len(menu))
