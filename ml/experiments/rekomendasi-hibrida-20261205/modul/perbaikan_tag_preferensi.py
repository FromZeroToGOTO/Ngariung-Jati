"""Perbaikan tag menu + skor preferensi.

Masalah yang diperbaiki
-----------------------
`muat.muat_menu()` mengembalikan baris `menu.csv` apa adanya. Kolom `tag` berisi
string bertitik koma seperti `'utama;ayam;bakar;gurih'`, TIDAK dipecah. Akibatnya:

    set(menu['M03']['tag'])
    -> {'u','t','a','m',';','i','k','n','b','r','g','h','y'}

Yang keluar adalah karakter, bukan tag. Ini terukur di 53 dari 53 menu, bukan
dugaan. Kode lama (`prediktif.py:45`) melakukan persis
`bool(set(body.preferensi) & set(menu.tag))`, sehingga irisan dengan `['pedas']`
selalu kosong dan preferensi tidak pernah cocok.

Kenapa tidak diperbaiki di `muat.py`
------------------------------------
Aturan wajib tahap R0-R7 melarang mengubah berkas lama. `muat.py` dipakai seluruh
tahap beku; mengubah keluarannya akan menggeser hash bukti R0-R7. Perbaikan
ditempatkan di modul baru ini, dan pemanggil yang butuh tag memakai fungsi di sini.

Kenapa preferensi TIDAK masuk model peringkat
---------------------------------------------
Preferensi adalah input saat permintaan, bukan kolom data latih. Tidak ada satu pun
kolom di `orders.csv` atau `order_items.csv` yang merekam preferensi pelanggan, jadi
tidak ada data untuk melatih bobotnya. Menambahkan preferensi sebagai fitur model
hanya bisa dilakukan dengan mengarang bobot.

Karena itu preferensi diterapkan sebagai PENYARING dan PENDORONG pada peringkat
akhir (`terapkan_preferensi`), bukan sebagai fitur model. Ini juga yang dilakukan
dummy lama, hanya saja dummy lama kena bug tag di atas sehingga tidak pernah bekerja.
"""

from __future__ import annotations

import pathlib
import sys

_MDL = pathlib.Path(__file__).resolve().parent
_A = _MDL.parent
for _p in (str(_A), str(_A / "model_v2"), str(_A / "protokol_v2"), str(_MDL)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

#: Pemisah tag di `menu.csv`. Terverifikasi: 34 tag unik, 2 sampai 4 tag per menu.
PEMISAH_TAG = ";"

#: Pengali skor untuk menu yang cocok preferensi. Bukan angka hasil CV, melainkan
#: keputusan pelaksana: cukup besar untuk menaikkan menu bertag cocok ke atas daftar,
#: cukup kecil untuk tidak mengalahkan seluruh sinyal keranjang.
BOBOT_COCOK_PREFERENSI = 1.5

#: Preferensi yang dikenal. Diambil dari tag yang benar-benar ada di menu.csv.
#: Preferensi di luar daftar ini TIDAK dibuang diam-diam: ia dilaporkan sebagai
#: tidak dikenal supaya endpoint bisa memberi tahu pengguna.
def tag_dikenal(menu: dict[str, dict]) -> set[str]:
    """Semua tag unik yang benar-benar ada di menu."""
    if not isinstance(menu, dict) or len(menu) == 0:
        raise ValueError(f"menu harus dict tidak kosong, bukan {type(menu).__name__}")
    keluar: set[str] = set()
    for mid, baris in menu.items():
        keluar.update(pecah_tag(baris.get("tag")))
    if len(keluar) == 0:
        # Semua tag kosong berarti pemecahan gagal; jangan kembalikan himpunan kosong
        # diam-diam karena semua preferensi akan tampak "tidak dikenal".
        raise ValueError("tidak ada tag yang terbaca dari menu; periksa kolom 'tag'")
    return keluar


def pecah_tag(nilai) -> list[str]:
    """Pecah satu nilai kolom `tag` menjadi daftar tag bersih.

    Args:
        nilai: isi kolom `tag`, biasanya `'utama;ayam;bakar;gurih'`. Boleh None.

    Returns:
        Daftar tag tanpa spasi pinggir dan tanpa entri kosong. Urutan dipertahankan
        agar keluaran deterministik.

    Raises:
        ValueError: bila `nilai` bukan string dan bukan None.
    """
    if nilai is None:
        return []
    if not isinstance(nilai, str):
        raise ValueError(f"tag harus string atau None, bukan {type(nilai).__name__}: {nilai!r}")
    return [t.strip() for t in nilai.split(PEMISAH_TAG) if t.strip()]


def periksa_tag_menu(menu: dict[str, dict]) -> dict:
    """Periksa kolom tag seluruh menu. Melempar bila ada yang tidak terbaca.

    Returns:
        Ringkasan: jumlah menu, jumlah tag unik, tag per menu min/maks.
    """
    if not isinstance(menu, dict) or len(menu) == 0:
        raise ValueError("menu kosong")
    jumlah: list[int] = []
    semua: set[str] = set()
    tanpa_tag: list[str] = []
    for mid, baris in menu.items():
        tags = pecah_tag(baris.get("tag"))
        if len(tags) == 0:
            tanpa_tag.append(mid)
        jumlah.append(len(tags))
        semua.update(tags)
    if tanpa_tag:
        raise ValueError(f"{len(tanpa_tag)} menu tanpa tag: {sorted(tanpa_tag)[:5]}")
    # Penjaga anti-regresi: tag satu karakter hampir pasti berarti pemecahan gagal.
    # Tag sah di data ini panjangnya 3 sampai 10 karakter.
    pendek = sorted(t for t in semua if len(t) <= 1)
    if pendek:
        raise ValueError(f"tag terlalu pendek, pemecahan gagal: {pendek[:10]}")
    return {
        "n_menu": len(menu),
        "n_tag_unik": len(semua),
        "tag_per_menu_min": min(jumlah),
        "tag_per_menu_maks": max(jumlah),
        "daftar_tag": sorted(semua),
    }


def skor_preferensi(menu_id: str, tags_menu: dict[str, list[str]],
                    preferensi: list[str]) -> float:
    """Nilai 1,0 bila menu memuat salah satu preferensi, 0,0 bila tidak.

    Args:
        menu_id: id menu.
        tags_menu: hasil `{menu_id: [tag, ...]}`.
        preferensi: daftar kata dari pengguna, sudah dinormalkan huruf kecil.

    Raises:
        ValueError: bila `preferensi` bukan list.
    """
    if not isinstance(preferensi, list):
        raise ValueError(f"preferensi harus list, bukan {type(preferensi).__name__}")
    if len(preferensi) == 0:
        return 0.0
    tags = tags_menu.get(menu_id)
    if tags is None:
        raise ValueError(f"menu_id {menu_id!r} tidak ada di tags_menu")
    return 1.0 if set(t.lower() for t in tags) & set(preferensi) else 0.0


def normalkan_preferensi(preferensi, tag_sah: set[str]) -> dict:
    """Normalkan preferensi pengguna dan pisahkan yang tidak dikenal.

    Args:
        preferensi: daftar kata dari pengguna. Boleh kosong.
        tag_sah: himpunan tag yang ada di menu.

    Returns:
        dict dengan `dipakai` (list tag dikenal, huruf kecil, unik, urut) dan
        `tidak_dikenal` (list tag yang tidak ada di menu).

    Raises:
        ValueError: bila `preferensi` bukan list atau memuat bukan string.
    """
    if not isinstance(preferensi, list):
        raise ValueError(f"preferensi harus list, bukan {type(preferensi).__name__}")
    if not isinstance(tag_sah, set):
        raise ValueError(f"tag_sah harus set, bukan {type(tag_sah).__name__}")
    dipakai: list[str] = []
    asing: list[str] = []
    for x in preferensi:
        if not isinstance(x, str):
            raise ValueError(f"preferensi memuat bukan string: {x!r}")
        kunci = x.strip().lower()
        if not kunci:
            continue
        if kunci in tag_sah:
            if kunci not in dipakai:
                dipakai.append(kunci)
        else:
            if kunci not in asing:
                asing.append(kunci)
    return {"dipakai": sorted(dipakai), "tidak_dikenal": sorted(asing)}


def tags_per_menu(menu: dict[str, dict]) -> dict[str, list[str]]:
    """`{menu_id: [tag, ...]}` untuk seluruh menu, sudah dipecah benar."""
    if not isinstance(menu, dict) or len(menu) == 0:
        raise ValueError("menu kosong")
    return {mid: pecah_tag(baris.get("tag")) for mid, baris in menu.items()}


def terapkan_preferensi(
    skor: dict[str, float],
    tags_menu: dict[str, list[str]],
    preferensi: list[str],
    bobot: float = BOBOT_COCOK_PREFERENSI,
) -> tuple[dict[str, float], dict]:
    """Naikkan skor menu yang cocok preferensi, tanpa mengubah urutan yang tidak cocok.

    Args:
        skor: `{menu_id: skor}` dari model.
        tags_menu: `{menu_id: [tag, ...]}`.
        preferensi: tag yang diminta pengguna, huruf kecil.
        bobot: pengali untuk menu yang cocok. Harus > 0.

    Returns:
        (skor_baru, ringkasan) dengan ringkasan memuat jumlah menu yang terpengaruh.

    Raises:
        ValueError: bila `skor` kosong, `bobot` tidak positif, atau ada menu_id di
        `skor` yang tidak punya tag.
    """
    if not isinstance(skor, dict) or len(skor) == 0:
        raise ValueError("skor kosong")
    if not isinstance(bobot, (int, float)) or bobot <= 0:
        raise ValueError(f"bobot harus angka positif, bukan {bobot!r}")
    if not isinstance(preferensi, list):
        raise ValueError(f"preferensi harus list, bukan {type(preferensi).__name__}")

    if len(preferensi) == 0:
        return dict(skor), {"n_cocok": 0, "n_dinilai": len(skor), "preferensi": []}

    baru: dict[str, float] = {}
    cocok: list[str] = []
    for mid, nilai in skor.items():
        if mid not in tags_menu:
            raise ValueError(f"menu {mid!r} ada di skor tetapi tidak punya tag")
        if skor_preferensi(mid, tags_menu, preferensi) > 0:
            baru[mid] = nilai * bobot
            cocok.append(mid)
        else:
            baru[mid] = nilai
    return baru, {
        "n_cocok": len(cocok),
        "n_dinilai": len(skor),
        "preferensi": list(preferensi),
        "menu_cocok": sorted(cocok)[:10],
    }


def main() -> None:
    """Uji kewajaran pada menu sebenarnya. Gagal berisik bila tag tidak terbaca."""
    import muat

    menu = muat.muat_menu()
    print("=" * 74)
    print("UJI PERBAIKAN TAG DAN PREFERENSI")
    print("=" * 74)

    # 1. bukti bug lama
    contoh = "M03"
    mentah = menu[contoh]["tag"]
    print(f"\n[1] bukti bug lama pada {contoh}")
    print(f"    tag mentah       : {mentah!r}")
    print(f"    set(mentah)      : {sorted(set(mentah))}")
    print(f"    pecah_tag(mentah): {pecah_tag(mentah)}")
    assert len(pecah_tag(mentah)) == len(mentah.split(PEMISAH_TAG))
    assert len(set(mentah)) > len(pecah_tag(mentah)), "bug lama tidak tereproduksi"

    # 2. periksa seluruh menu
    print(f"\n[2] periksa 53 menu")
    ringkas = periksa_tag_menu(menu)
    print(f"    menu        : {ringkas['n_menu']}")
    print(f"    tag unik    : {ringkas['n_tag_unik']}")
    print(f"    tag per menu: {ringkas['tag_per_menu_min']}..{ringkas['tag_per_menu_maks']}")

    # 3. irisan preferensi benar-benar berubah
    print(f"\n[3] irisan preferensi, cara lama vs cara baru")
    for pref in ("pedas", "ikan", "gurih"):
        cara_lama = [mid for mid, b in menu.items()
                     if set(pref) & set(b["tag"])]
        cara_baru = [mid for mid, b in menu.items()
                     if pref in pecah_tag(b["tag"])]
        print(f"    {pref:6s}: cara lama {len(cara_lama):3d} menu | "
              f"cara baru {len(cara_baru):3d} menu")
        assert len(cara_baru) > 0, f"tag {pref} tidak ditemukan, data berubah"

    # 4. preferensi asing dilaporkan, bukan dibuang diam-diam
    print(f"\n[4] normalkan preferensi")
    sah = tag_dikenal(menu)
    hasil = normalkan_preferensi(["Pedas", "IKAN", "keju", "pedas"], sah)
    print(f"    dipakai       : {hasil['dipakai']}")
    print(f"    tidak dikenal : {hasil['tidak_dikenal']}")
    assert "keju" in hasil["tidak_dikenal"]
    assert hasil["dipakai"] == ["ikan", "pedas"]

    # 5. terapkan ke skor: urutan berubah pada uji terkontrol
    print(f"\n[5] terapkan preferensi ke skor")
    tm = tags_per_menu(menu)
    skor_awal = {mid: float(i) / 100.0 for i, mid in enumerate(sorted(menu))}
    baru, lap = terapkan_preferensi(skor_awal, tm, ["ikan"])
    naik = [mid for mid in skor_awal if baru[mid] > skor_awal[mid]]
    print(f"    menu cocok 'ikan' : {lap['n_cocok']}")
    print(f"    menu naik         : {sorted(naik)}")
    assert lap["n_cocok"] > 0, "preferensi tidak berpengaruh, uji tidak sah"
    # yang tidak cocok TIDAK boleh berubah
    for mid in skor_awal:
        if mid not in naik:
            assert baru[mid] == skor_awal[mid], f"{mid} berubah padahal tidak cocok"

    # 6. preferensi kosong tidak mengubah apa pun
    sama, lap2 = terapkan_preferensi(skor_awal, tm, [])
    assert sama == skor_awal and lap2["n_cocok"] == 0
    print(f"    preferensi kosong : skor identik, 0 cocok")

    # 7. masukan salah harus ditolak.
    # Catatan: pecah_tag(None) memang mengembalikan [] dan TIDAK melempar, karena
    # None berarti tag kosong. Yang harus ditolak adalah tipe selain str/None,
    # seperti bilangan atau list.
    print(f"\n[6] penjaga masukan salah")
    kasus = [
        ("preferensi bukan list", lambda: terapkan_preferensi(skor_awal, tm, "pedas")),
        ("tag berupa int", lambda: pecah_tag(42)),
        ("tag berupa list", lambda: pecah_tag(["pedas"])),
        ("skor kosong", lambda: terapkan_preferensi({}, tm, ["pedas"])),
        ("bobot nol", lambda: terapkan_preferensi(skor_awal, tm, ["pedas"], bobot=0)),
        ("menu tanpa tag", lambda: terapkan_preferensi({"M99": 1.0}, tm, ["pedas"])),
    ]
    for ket, fn in kasus:
        try:
            fn()
        except ValueError as e:
            print(f"    ditolak: {ket:22s} -> {type(e).__name__}")
        else:
            raise AssertionError(f"penjaga gagal menolak: {ket}")

    # None memang boleh dan menghasilkan daftar kosong, bukan error
    assert pecah_tag(None) == []
    print(f"    diterima: tag None     -> [] (memang kosong, bukan error)")

    print("\nSEMUA UJI LULUS")


if __name__ == "__main__":
    main()
