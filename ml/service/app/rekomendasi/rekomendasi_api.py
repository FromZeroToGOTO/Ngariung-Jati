"""rekomendasi_api.py: jalur inferensi untuk endpoint /ai/recommend.

Aturan pokok: fungsi skor dan pembentuk konteks di sini SAMA PERSIS dengan yang
dipakai evaluasi. Tidak ada jalur kode ganda:

    evaluasi  -> kontekstual_v2.bangun_konteks -> hibrida_v2.skor_penuh
    endpoint  -> kontekstual_v2.bangun_konteks -> hibrida_v2.skor_penuh

Yang berbeda hanya pembentukan DAFTAR KANDIDAT: evaluasi memakai seluruh menu
snapshot, endpoint memakai ``menu_tersedia`` dari payload. Perbedaan itu wajar
dan diuji.

Modul ini belum dipasang ke layanan AI; Daffa yang memasang. Berkas ini tidak
menyentuh ``schemas.py`` maupun ``main.py``.

EMPAT TEMUAN PEMERIKSAAN R6
===========================

1. Kandidat wajib dibatasi ``menu_tersedia`` dari PAYLOAD, bukan kolom
   ``tersedia`` di snapshot. ``kontekstual.saring_tersedia`` membaca kolom
   snapshot (di data ini seluruhnya ``true``), jadi fungsi itu TIDAK boleh
   dipakai endpoint: menu yang backend bilang habis HARI INI tidak akan
   tersaring. Endpoint memakai daftar payload apa adanya. Diuji butir 2 & 14.

2. Kinerja: ``hibrida_v2.skor_asosiasi`` semula memindai SELURUH 23.146 aturan
   untuk setiap kombinasi keranjang. Terukur pada versi itu: 811 ms untuk
   keranjang 1 item, 2.203 ms untuk 10 item, 9.786 ms untuk 17 item -- jauh di
   atas batas 100 ms. Angka skornya benar; yang salah hanya cara mencarinya.
   Keadaan sekarang: ``latih_v2.latih_model`` sudah menyimpan ``indeks_aturan``
   dan ``paket`` di dalam artefak, dan ``hibrida_v2.skor_penuh`` memakainya.
   Modul ini TIDAK lagi menambal apa pun: ia hanya memakai model apa adanya.
   Bila artefak lama tanpa ``indeks_aturan``/``paket`` dimuat, modul membangun
   keduanya di salinan model (:func:`lengkapi_artefak`) supaya tetap cepat dan
   tanpa mengubah berkas mana pun.

3. ``hibrida_v2`` TIDAK punya ``teks_alasan``; yang punya adalah
   ``model_v2/hibrida.py``. Kode awal memeriksa ``hasattr(H, "teks_alasan")``
   yang selalu False, sehingga alasannya diam-diam jatuh ke teks cadangan.
   Sekarang :func:`_alasan` memakai ``hibrida.teks_alasan`` yang benar-benar ada.

4. ``hibrida.teks_alasan`` membaca ``model['indeks_aturan']``, sedangkan
   artefak lama tidak memilikinya. Tanpa indeks, alasan selalu jatuh ke "sering
   dipesan pelanggan" dan kehilangan asosiasi. Indeks dibangun di sini dari
   ``aturan`` (bukan ditebak).

Cara pakai di layanan AI::

    import rekomendasi_api as R
    model = R.lengkapi_artefak(artefak)   # sekali saat start, idempoten
    hasil = R.recommend(payload, model)
"""

from __future__ import annotations

import hashlib
import json
import pathlib
import sys
from collections import defaultdict

_MDL = pathlib.Path(__file__).resolve().parent
# Di repo semua modul berada di folder yang SAMA dengan berkas ini, jadi hanya
# _MDL yang perlu. Jangan tambahkan parent: itu folder "app", isinya bukan modul model.
if str(_MDL) not in sys.path:
    sys.path.insert(0, str(_MDL))

import aturan as aturan_p1  # noqa: E402
import hibrida as hibrida_lama  # noqa: E402
import hibrida_v2 as H  # noqa: E402
import kontekstual as kontekstual_lama  # noqa: E402
import kontekstual_v2 as K  # noqa: E402

#: Maksimum saran, sesuai kontrak.
MAKS_SARAN = 5

#: Nama versi model. 8 karakter pertama hash artefak ditempelkan oleh
#: :func:`_versi_model`, sesuai butir 6 tugas R6.
NAMA_MODEL = "sumping-hibrida-v2"

#: Penanda ID yang bukan bilangan bulat. Kontrak memakai menu_item_id bilangan
#: bulat sedangkan menu.csv memakai "M01"; pemetaan resmi BELUM ADA, lihat
#: PEMETAAN_ID.md. ID diteruskan apa adanya dan dicocokkan persis, supaya tidak
#: ada penerjemahan karangan.
ID_TERUSKAN = True

#: Seed tetap untuk semua keacakan di modul ini. Jalur produksi tidak memakai
#: keacakan sama sekali; nilai ini dipakai :func:`muat_model_uji` dan uji.
SEED = 20261129

#: Cache hash versi model: ``{id(model): (model, versi)}``. Menyerialisasi
#: 23.146 aturan per permintaan itu ~1,5 detik; hasilnya hanya 8 karakter dan
#: tidak berubah selama objek modelnya sama. Disimpan bersama referensinya
#: supaya id yang didaur ulang Python tidak bisa menipu cache.
_HASH: dict[int, tuple[object, str]] = {}

#: Kunci artefak yang WAJIB ada. Tanpa salah satunya, model tetap bisa
#: menghasilkan saran tetapi angkanya tidak lagi sesuai yang dievaluasi.
#: Diperiksa oleh :func:`periksa_artefak`, dipanggil sekali saat start.
#:
#: Kenapa tiga kunci ini dan bukan semua kunci: hanya ketiganya yang, bila
#: hilang, membuat skor bergeser TANPA error. Terukur dengan menghapus satu
#: kunci dari artefak latih lalu membandingkan skor lima saran teratas:
#:   tanpa 'bobot'        -> 4 dari 5 skor berubah (memakai BOBOT_BAKU kode)
#:   tanpa 'popularitas'  -> 4 dari 5 skor berubah
#:   tanpa 'ambang_dapur' -> 4 dari 5 skor berubah, gerbang cepat saji mati
#: Kunci lain ('param', 'komponen_kontekstual', 'menu_id', 'n_aturan',
#: 'n_basket_latih', 'validasi', 'maks_ante') tidak mengubah skor bila hilang,
#: jadi tidak diwajibkan di sini. 'indeks_aturan' dan 'paket' dibangun ulang
#: oleh :func:`lengkapi_artefak`, juga tidak diwajibkan.
KUNCI_WAJIB = ("bobot", "popularitas", "ambang_dapur")


# ---------------------------------------------------------------------------
# ID dan keranjang
# ---------------------------------------------------------------------------
def _id_menu(entri: dict) -> str:
    """Ambil id menu dari satu entri ``menu_tersedia``.

    Raises:
        ValueError: bila entri bukan dict atau tidak punya id sama sekali.
    """
    if not isinstance(entri, dict):
        raise ValueError(f"entri menu_tersedia bukan dict: {entri!r}")
    for kunci in ("menu_item_id", "id", "menu_id"):
        if kunci in entri and entri[kunci] is not None:
            return str(entri[kunci])
    raise ValueError(f"entri menu_tersedia tanpa id: {entri!r}")


def _keranjang_dari_payload(payload: dict) -> set[str]:
    """Kumpulkan menu_id dari ``payload['keranjang']``.

    Keranjang kosong adalah keadaan SAH (pelanggan belum memesan apa pun), jadi
    tidak melempar error. Yang ditolak adalah bentuk yang salah.

    Raises:
        ValueError: bila keranjang bukan list atau ada entri tanpa menu_item_id.
    """
    mentah = payload.get("keranjang")
    if mentah is None:
        return set()
    if not isinstance(mentah, list):
        raise ValueError(f"keranjang harus list, bukan {type(mentah).__name__}")
    hasil: set[str] = set()
    for baris in mentah:
        if not isinstance(baris, dict):
            raise ValueError(f"entri keranjang bukan dict: {baris!r}")
        mid = baris.get("menu_item_id")
        if mid is None:
            raise ValueError(f"entri keranjang tanpa menu_item_id: {baris!r}")
        hasil.add(str(mid))
    return hasil


def kandidat_dari_payload(payload: dict) -> list[str]:
    """Daftar kandidat: HANYA menu yang dikirim backend, urut deterministik.

    Ini yang membedakan endpoint dari evaluasi. Evaluasi memakai seluruh menu
    snapshot lalu menyaringnya dengan kolom ``tersedia``; endpoint memakai daftar
    payload apa adanya, karena backend tahu menu mana yang habis HARI INI.

    Raises:
        ValueError: bila ``menu_tersedia`` tidak ada, bukan list, atau kosong.
    """
    entri = payload.get("menu_tersedia")
    if entri is None:
        raise ValueError(
            "payload tidak memuat menu_tersedia; kandidat tidak bisa ditentukan"
        )
    if not isinstance(entri, list):
        raise ValueError(f"menu_tersedia harus list, bukan {type(entri).__name__}")
    if not entri:
        raise ValueError("menu_tersedia kosong; tidak ada yang boleh disarankan")
    ids = sorted({_id_menu(e) for e in entri})
    if not ids:
        raise ValueError("menu_tersedia kosong setelah pembacaan id")
    return ids


def _entri_menu_payload(payload: dict) -> dict[str, dict]:
    """Peta ``{menu_id: entri}`` dari ``menu_tersedia`` (entri terakhir menang)."""
    peta: dict[str, dict] = {}
    for e in payload.get("menu_tersedia") or []:
        peta[_id_menu(e)] = e
    return peta


# ---------------------------------------------------------------------------
# Konteks
# ---------------------------------------------------------------------------
def _beban_dari_payload(payload: dict) -> int | None:
    """Baca beban dapur dari payload; ``jumlah_pesanan_aktif`` menang.

    ``jumlah_pesanan_aktif`` adalah nama yang diusulkan kontrak
    (CELAH_KONTRAK_R6.md); ``beban_dapur`` nama lama. Bila keduanya ada, yang
    baru menang.

    Float yang bulat (13.0) DITERIMA karena JSON tidak membedakan 13 dan 13.0.
    Float yang tidak bulat (13.5) DITOLAK: beban adalah cacah pesanan, jadi 13,5
    pesanan tidak punya arti. Nilai tidak sah TIDAK diganti default diam-diam --
    itu akan menyembunyikan bug backend.

    Raises:
        ValueError: bila nilai ada tetapi bukan bilangan bulat >= 0 yang sah.
    """
    beban = payload.get("jumlah_pesanan_aktif")
    nama = "jumlah_pesanan_aktif"
    if beban is None:
        beban = payload.get("beban_dapur")
        nama = "beban_dapur"
    if beban is None:
        return None
    if isinstance(beban, bool):
        raise ValueError(f"{nama} harus bilangan bulat, bukan bool ({beban!r})")
    if isinstance(beban, float):
        if not beban.is_integer():
            raise ValueError(
                f"{nama} harus bilangan bulat; {beban!r} bukan cacah pesanan yang sah"
            )
        nilai = int(beban)
    elif isinstance(beban, int):
        nilai = beban
    elif isinstance(beban, str):
        teks = beban.strip()
        try:
            angka = float(teks)
        except ValueError as e:
            raise ValueError(
                f"{nama} berupa string yang bukan angka: {beban!r}"
            ) from e
        if not angka.is_integer():
            raise ValueError(
                f"{nama} berupa string bukan bilangan bulat: {beban!r}"
            )
        nilai = int(angka)
    else:
        raise ValueError(
            f"{nama} bertipe tidak dikenal: {type(beban).__name__} ({beban!r})"
        )
    if nilai < 0:
        raise ValueError(f"{nama} tidak boleh negatif: {nilai!r}")
    return nilai


def _jumlah_orang_dari_payload(payload: dict) -> int | None:
    """Baca ``jumlah_orang``; float bulat diterima, selain itu ditolak."""
    nilai = payload.get("jumlah_orang")
    if nilai is None:
        return None
    if isinstance(nilai, bool):
        raise ValueError(f"jumlah_orang harus bilangan bulat, bukan bool ({nilai!r})")
    if isinstance(nilai, float):
        if not nilai.is_integer():
            raise ValueError(f"jumlah_orang harus bilangan bulat: {nilai!r}")
        nilai = int(nilai)
    elif not isinstance(nilai, int):
        raise ValueError(
            f"jumlah_orang bertipe tidak dikenal: {type(nilai).__name__} ({nilai!r})"
        )
    if nilai < 1:
        raise ValueError(f"jumlah_orang harus >= 1: {nilai!r}")
    return nilai


def bangun_konteks_payload(payload: dict, komponen=K.KOMPONEN_BAKU) -> tuple[dict, dict]:
    """Bentuk konteks dari payload plus laporan kelengkapan.

    Memanggil :func:`kontekstual_v2.bangun_konteks` -- fungsi yang SAMA dengan
    jalur evaluasi. Tidak ada penyusunan konteks sendiri di sini.

    Returns:
        ``(konteks, laporan_kelengkapan)``; laporannya dipakai
        ``peringatan_konteks``.

    Raises:
        ValueError: bila ``jumlah_orang``/beban ada tetapi tidak sah.
    """
    konteks = K.bangun_konteks(
        jumlah_orang=_jumlah_orang_dari_payload(payload),
        waktu=payload.get("waktu"),
        beban_dapur=_beban_dari_payload(payload),
        preferensi=payload.get("preferensi"),
        komponen=komponen,
    )
    return konteks, K.periksa_kelengkapan(konteks, komponen)


# ---------------------------------------------------------------------------
# Kelengkapan artefak (tanpa menambal modul bersama)
# ---------------------------------------------------------------------------
def _indeks_aturan(aturan_itemset) -> dict[frozenset, list[tuple[str, float]]]:
    """Indeks ``anteseden -> [(konsekuen, confidence)]`` dari daftar aturan.

    Bentuknya sama dengan yang dibuat ``latih_v2.latih_model``. Dipakai hanya
    sebagai jalan cadangan untuk artefak lama yang belum menyimpan indeks.
    """
    idx: dict[frozenset, list[tuple[str, float]]] = defaultdict(list)
    for a in aturan_itemset or ():
        idx[frozenset(a["anteseden"])].append((a["konsekuen"], float(a["confidence"])))
    peta = dict(idx)
    for kunci in peta:
        peta[kunci].sort(key=lambda kc: (-kc[1], kc[0]))
    return peta


def periksa_artefak(model: dict) -> None:
    """Pastikan artefak lengkap sebelum model dipakai melayani.

    Dipanggil SEKALI saat start, bukan per permintaan. Tujuannya menolak
    artefak yang tidak lengkap dengan pesan yang menyebut apa yang kurang,
    bukan membiarkannya melayani dengan skor yang sudah bergeser.

    Kenapa ini perlu, bukan sekadar kehati-hatian: tanpa pemeriksaan ini,
    artefak yang kehilangan ``bobot`` tetap memberi lima saran yang terlihat
    wajar, karena :func:`hibrida_v2.normalkan_bobot` diam-diam memakai
    ``BOBOT_BAKU``. Skor ikut bergeser tanpa satu pun error. Artefak yang
    kehilangan ``popularitas`` dan ``aturan`` sekaligus bahkan masih memberi
    lima saran, karena semua skor nol dan urutannya jatuh ke tie-break id.

    Args:
        model: dict model terlatih, sudah melewati :func:`lengkapi_artefak`.

    Raises:
        ValueError: menyebut setiap kunci yang hilang atau tidak sah, dan
            menyebut ``validasi`` yang menyatakan model tidak lulus.
    """
    if not isinstance(model, dict):
        raise ValueError(f"model harus dict, bukan {type(model).__name__}")

    kurang = [k for k in KUNCI_WAJIB if model.get(k) is None]
    if kurang:
        raise ValueError(
            "artefak tidak lengkap, kunci hilang: " + ", ".join(kurang)
            + ". Tanpa kunci itu model tetap melayani tetapi skornya tidak "
            "sesuai yang dievaluasi. Latih ulang dengan simpan_artefak.py, "
            "atau lengkapi artefak sebelum dipakai."
        )

    # Nilai yang ada tetapi tidak masuk akal juga harus berhenti di sini,
    # bukan dibiarkan menghasilkan skor aneh.
    bobot = model["bobot"]
    if not isinstance(bobot, dict) or not bobot:
        raise ValueError(f"model['bobot'] harus dict tidak kosong, bukan {bobot!r}")
    total = sum(float(bobot.get(k, 0.0))
                for k in ("popularitas", "asosiasi", "kontekstual"))
    if total <= 0:
        raise ValueError(f"total bobot harus > 0, bukan {total!r} (bobot={bobot!r})")

    pop = model["popularitas"]
    if not isinstance(pop, dict) or not pop:
        raise ValueError(
            f"model['popularitas'] harus dict tidak kosong, bukan {type(pop).__name__}"
            " berisi {}"
        )

    ambang = model["ambang_dapur"]
    if isinstance(ambang, bool) or not isinstance(ambang, (int, float)):
        raise ValueError(
            f"model['ambang_dapur'] harus bilangan, bukan {type(ambang).__name__}"
        )
    if ambang < 0:
        raise ValueError(f"model['ambang_dapur'] tidak boleh negatif: {ambang!r}")

    # Blok 'validasi' ditulis saat latih. Selama ini ia hanya disimpan dan tidak
    # pernah dibaca, sehingga artefak yang menyatakan dirinya TIDAK lulus tetap
    # dilayani dengan tenang. Sekarang ia dipakai sebagai penjaga.
    val = model.get("validasi")
    if val is None:
        raise ValueError(
            "artefak tidak punya 'validasi'. Artefak harus berasal dari "
            "simpan_artefak.py yang menulis hasil pemeriksaan saat latih."
        )
    if not isinstance(val, dict):
        raise ValueError(f"model['validasi'] harus dict, bukan {type(val).__name__}")
    if val.get("lulus") is not True:
        raise ValueError(
            f"artefak menyatakan dirinya TIDAK lulus saat latih "
            f"(validasi.lulus={val.get('lulus')!r}); jangan dilayani"
        )
    nol_wajib = val.get("komponen_nol_wajib") or []
    if nol_wajib:
        raise ValueError(
            "komponen kontekstual wajib bernilai nol seluruhnya: "
            + ", ".join(str(k) for k in nol_wajib)
            + ". Model seperti itu tidak boleh dilayani."
        )


def lengkapi_artefak(model: dict) -> dict:
    """Pastikan model punya ``indeks_aturan`` dan ``paket``; idempoten.

    ``latih_v2.latih_model`` versi sekarang sudah menyimpan keduanya. Fungsi ini
    menutup artefak LAMA (atau artefak yang dibuat tangan) yang belum punya
    keduanya, supaya skor asosiasi dan paket grup tidak perlu memindai 23 ribu
    aturan per kandidat.

    Tidak mengubah berkas dan tidak menambal modul bersama: yang dikembalikan
    adalah SALINAN model yang sudah lengkap. Model yang sudah lengkap
    dikembalikan APA ADANYA (objek yang sama), supaya pemanggil tidak kehilangan
    identitas objek yang dipakai sebagai kunci cache.

    Args:
        model: dict model terlatih.

    Returns:
        Model lengkap.

    Raises:
        ValueError: bila model None, tidak punya menu, atau tidak lengkap
            menurut :func:`periksa_artefak`.
    """
    if not isinstance(model, dict):
        raise ValueError(f"model harus dict, bukan {type(model).__name__}")
    if not model.get("menu"):
        raise ValueError("model['menu'] kosong")

    # Diperiksa SEBELUM indeks dibangun, supaya artefak cacat berhenti dalam
    # mikrodetik, bukan setelah memindai 23 ribu aturan.
    periksa_artefak(model)

    butuh_indeks = model.get("indeks_aturan") is None
    butuh_paket = model.get("paket") is None
    if not butuh_indeks and not butuh_paket:
        return model

    lengkap = dict(model)
    aturan_itemset = model.get("aturan") or []
    if butuh_indeks:
        lengkap["indeks_aturan"] = _indeks_aturan(aturan_itemset)
    if butuh_paket:
        lengkap["paket"] = kontekstual_lama.daftar_paket(aturan_itemset)
    return lengkap


# ---------------------------------------------------------------------------
# Skor
# ---------------------------------------------------------------------------
def _sah_dari_payload(payload: dict, model: dict) -> list[str]:
    """Kandidat sah = ada di ``menu_tersedia`` DAN ada di menu model.

    Menu yang tidak dikenal model tidak punya baris untuk dihitung
    (popularitas, kelas_masak, andalan), jadi dibuang. Kandidat memang berasal
    dari ``menu_tersedia``, sehingga id di luar daftar itu tidak pernah masuk --
    ini yang menegakkan butir 14 tanpa penyaring tambahan.

    Raises:
        ValueError: bila model tidak punya menu.
    """
    menu = model.get("menu")
    if not menu:
        raise ValueError("model['menu'] kosong")
    return [c for c in kandidat_dari_payload(payload) if c in menu]


def skor_untuk_uji(payload: dict, model: dict) -> dict[str, float]:
    """Skor penuh untuk seluruh kandidat payload. Dipakai uji paritas.

    Ini pembungkus tipis di atas :func:`hibrida_v2.skor_penuh`; tidak ada
    perhitungan skor sendiri di sini.

    Raises:
        ValueError: bila payload tidak lengkap atau model tidak sah.
    """
    komponen = model.get("komponen_kontekstual", K.KOMPONEN_BAKU)
    konteks, _lap = bangun_konteks_payload(payload, komponen)
    keranjang = _keranjang_dari_payload(payload)
    return H.skor_penuh(
        keranjang, konteks, model, kandidat=_sah_dari_payload(payload, model)
    )


def _normalisasi_skor(skor: dict[str, float]) -> dict[str, float]:
    """Normalkan skor ke 0..1 dengan membagi nilai maksimum.

    BUKAN softmax, dan alasannya bisa diperiksa: skor mentah ``skor_penuh`` sudah
    0..1 per kandidat, jadi softmax hanya akan mengubahnya menjadi distribusi
    peluang yang membuat selisih kecil tampak besar (0,41 vs 0,40 menjadi
    kira-kira 0,50 vs 0,50) sehingga angka di kontrak menyesatkan. Membagi dengan
    maksimum menjaga URUTAN dan membuat 1,0 berarti "kandidat teratas pada
    permintaan ini".

    Akibat yang harus dibaca pembaca kontrak: skor bersifat RELATIF TERHADAP
    PERMINTAAN, bukan terhadap seluruh riwayat. Kandidat peringkat 1 selalu 1,0,
    dan menu yang sama bisa punya skor berbeda di permintaan lain. Ini ditulis
    juga di LAPORAN_R6.md.

    Bila semua skor <= 0, semua hasil 0.0 (bukan pembagian nol).
    """
    if not skor:
        return {}
    puncak = max(skor.values())
    if puncak <= 0:
        return {k: 0.0 for k in skor}
    return {k: v / puncak for k, v in skor.items()}


def _versi_model(model: dict) -> str:
    """``NAMA_MODEL`` + 8 karakter pertama hash artefak (butir 6 tugas R6).

    Hash diambil dari ``model['hash_artefak']`` bila ada. Bila tidak ada, hash
    dihitung dari isi model yang menentukan skor (menu, popularitas, aturan,
    ambang, bobot, komponen, maks_ante). Tidak ada nilai default diam-diam:
    model yang tidak punya hash DAN tidak punya menu/aturan ditolak.

    Hash-nya DI-CACHE per objek model. Tanpa cache ini, setiap permintaan
    menyerialisasi 23.146 aturan (~1,5 detik) hanya untuk menulis 8 karakter —
    terukur, dan itu yang membuat p99 jauh di atas batas sebelum diperbaiki.
    Cache memakai ``id(model)`` dengan pemeriksaan ``is``, jadi id yang didaur
    ulang Python tidak bisa menipu.

    Raises:
        ValueError: bila versi tidak bisa ditentukan.
    """
    nyata = model.get("hash_artefak")
    if nyata:
        return f"{NAMA_MODEL}+{str(nyata)[:8]}"

    kunci = id(model)
    entri = _HASH.get(kunci)
    if entri is not None and entri[0] is model:
        return entri[1]

    inti = {
        "menu_id": sorted(model.get("menu") or {}),
        "popularitas": {k: round(float(v), 12)
                        for k, v in (model.get("popularitas") or {}).items()},
        "aturan": [
            [sorted(a["anteseden"]), a["konsekuen"], round(float(a["confidence"]), 12)]
            for a in (model.get("aturan") or [])
        ],
        "ambang_dapur": model.get("ambang_dapur"),
        "bobot": model.get("bobot"),
        "komponen": list(model.get("komponen_kontekstual") or ()),
        "maks_ante": model.get("maks_ante"),
    }
    if not inti["menu_id"] or not inti["aturan"]:
        raise ValueError(
            "model tidak punya hash_artefak DAN tidak punya menu/aturan; "
            "versi model tidak bisa ditentukan"
        )
    blob = json.dumps(inti, sort_keys=True, ensure_ascii=False, default=str)
    versi = f"{NAMA_MODEL}+{hashlib.sha256(blob.encode('utf-8')).hexdigest()[:8]}"
    _HASH[kunci] = (model, versi)
    return versi


# ---------------------------------------------------------------------------
# Kebijakan varian
# ---------------------------------------------------------------------------
def _harga(varian: dict) -> float | None:
    """Harga varian sebagai float, atau None bila tidak ada/tidak terbaca."""
    harga = varian.get("harga")
    if harga is None:
        return None
    try:
        return float(harga)
    except (TypeError, ValueError):
        return None


def _jumlah_dipesan(varian: dict) -> int:
    """Jumlah pesanan varian; 0 bila tidak dikirim (bukan kegagalan).

    Menerima tiga nama kunci yang mungkin dipakai backend. Selama kontrak belum
    mengirim salah satunya, hasilnya 0 dan aturan kedua tidak pernah aktif --
    dicatat di CELAH_KONTRAK_R6.md.
    """
    for kunci in ("jumlah_dipesan", "jumlah_pesanan", "terjual"):
        if kunci in varian and varian[kunci] is not None:
            try:
                return int(varian[kunci])
            except (TypeError, ValueError):
                return 0
    return 0


def _varian_terpilih(payload: dict, lolos: list[str]) -> dict[str, str | None]:
    """Pilih SATU varian per menu yang lolos. Aturan tertulis dan diuji.

    Model bekerja di LEVEL MENU (satu ``menu_id`` = satu kandidat). Kontrak
    menuntut satu ``menu_variant_id`` per saran, jadi harus ada aturan memilih.
    Aturannya, berurutan:

    1. Bila ``budget_per_orang`` dikirim DAN ada varian dengan
       ``harga <= budget_per_orang``, kandidat dibatasi ke varian itu.
    2. Di antara kandidat yang tersisa, urutkan:
       a. ``harga`` MENAIK            -> varian termurah menang,
       b. ``jumlah_dipesan`` MENURUN  -> paling sering dipesan menang,
       c. ``id`` varian MENAIK        -> penentu akhir supaya deterministik.
    3. Varian teratas dipilih. Menu tanpa varian sama sekali -> ``None``.

    Catatan jujur: ``jumlah_dipesan`` TIDAK ADA di kontrak ``MenuTersedia``
    sekarang (lihat CELAH_KONTRAK_R6.md). Selama field itu tidak dikirim, aturan
    (2b) tidak pernah aktif dan varian terpilih selalu yang TERMURAH di dalam
    budget. Ini bukan default diam-diam: perilakunya diuji, dan hilangnya field
    itu diusulkan ke Juanda/Daffa di dokumen celah kontrak.

    Bila SEMUA varian lebih mahal dari budget, penyaring budget tidak dipakai dan
    aturan (2) berlaku pada seluruh varian. Menu tetap disarankan karena model
    menilai MENU, bukan varian; membuang menu gara-gara harga varian akan
    mengubah daftar saran berdasarkan hal yang tidak dipertimbangkan model.

    Raises:
        ValueError: bila ``budget_per_orang`` ada tetapi bukan angka.
    """
    budget = payload.get("budget_per_orang")
    if budget is not None:
        try:
            budget = float(budget)
        except (TypeError, ValueError):
            raise ValueError(
                f"budget_per_orang bukan angka: {payload.get('budget_per_orang')!r}"
            ) from None

    peta = {mid: (e.get("varian") or [])
            for mid, e in _entri_menu_payload(payload).items()}

    hasil: dict[str, str | None] = {m: None for m in lolos}
    for mid in lolos:
        calon = [v for v in peta.get(mid) or [] if isinstance(v, dict)]
        if not calon:
            continue
        if budget is not None:
            masuk = [v for v in calon if _harga(v) is not None and _harga(v) <= budget]
            if masuk:
                calon = masuk

        def kunci(v: dict):
            harga = _harga(v)
            return (harga if harga is not None else float("inf"),
                    -_jumlah_dipesan(v),
                    str(v.get("id", "")))

        calon.sort(key=kunci)
        vid = calon[0].get("id")
        hasil[mid] = str(vid) if vid is not None else None
    return hasil


# ---------------------------------------------------------------------------
# Alasan
# ---------------------------------------------------------------------------
def _indeks_untuk_alasan(model: dict) -> dict | None:
    """``model['indeks_aturan']``; dibangun dari ``aturan`` bila belum ada."""
    if model.get("indeks_aturan"):
        return model["indeks_aturan"]
    aturan_itemset = model.get("aturan") or []
    if not aturan_itemset:
        return None
    indeks: dict[frozenset, list[tuple[str, float]]] = defaultdict(list)
    for a in aturan_itemset:
        indeks[frozenset(a["anteseden"])].append((a["konsekuen"], float(a["confidence"])))
    return dict(indeks)


def _alasan(menu_id: str, keranjang: set[str], konteks: dict, model: dict) -> str:
    """Teks alasan satu saran.

    Memakai :func:`hibrida.teks_alasan` yang SUDAH ADA -- teks yang sama dengan
    jalur lama, supaya tidak ada dua gaya alasan dalam satu produk.

    ``hibrida.teks_alasan`` membaca ``model['indeks_aturan']`` yang tidak dibuat
    ``latih_v2.latih_model`` (latih_v2 hanya membuat ``aturan``). Indeks karena itu
    dibangun di sini dari ``aturan`` bila belum ada -- tidak ditebak, dihitung dari
    isi model yang sama.

    Returns:
        Satu kalimat alasan, tidak pernah string kosong.
    """
    indeks = _indeks_untuk_alasan(model)
    model_pakai = dict(model)
    if indeks is not None:
        model_pakai["indeks_aturan"] = indeks
    teks = hibrida_lama.teks_alasan(menu_id, keranjang, konteks, model_pakai)
    return teks or _alasan_cadangan(menu_id, konteks, model)


def _alasan_cadangan(menu_id: str, konteks: dict, model: dict) -> str:
    """Alasan paling sederhana; hanya bila ``teks_alasan`` menghasilkan kosong."""
    menu = model.get("menu") or {}
    nama = (menu.get(menu_id) or {}).get("nama", menu_id)
    if konteks.get("beban_dapur") is not None:
        return f"{nama}: sering dipesan bersama menu lain di keranjang ini"
    return f"{nama}: menu yang sering dipesan pelanggan lain"


# ---------------------------------------------------------------------------
# Endpoint
# ---------------------------------------------------------------------------
def recommend(payload: dict, model: dict, k: int = MAKS_SARAN) -> dict:
    """Saran untuk satu permintaan, sesuai bentuk kontrak.

    Args:
        payload: dict permintaan dengan ``keranjang``, ``menu_tersedia``,
            ``jumlah_orang``, ``preferensi``, ``waktu``, dan opsional
            ``jumlah_pesanan_aktif``/``beban_dapur`` serta ``budget_per_orang``.
        model: model terlatih.
        k: jumlah saran maksimum, 1..5 sesuai kontrak.

    Returns:
        ``{"rekomendasi": [{"menu_item_id", "menu_variant_id", "alasan", "skor"}],
        "model_versi": str, "peringatan_konteks": [str]}``.

    Raises:
        ValueError: bila k tidak sah, payload tidak sah, ``menu_tersedia``
            kosong, atau model tidak punya menu.
    """
    if isinstance(k, bool) or not isinstance(k, int):
        raise ValueError(f"k harus bilangan bulat, bukan {type(k).__name__} ({k!r})")
    if k < 1:
        raise ValueError(f"k harus >= 1, bukan {k!r}")
    if not isinstance(payload, dict):
        raise ValueError(f"payload harus dict, bukan {type(payload).__name__}")

    menu = model.get("menu")
    if not menu:
        raise ValueError("model['menu'] kosong")

    komponen = model.get("komponen_kontekstual", K.KOMPONEN_BAKU)
    konteks, laporan = bangun_konteks_payload(payload, komponen)
    keranjang = _keranjang_dari_payload(payload)
    sah = _sah_dari_payload(payload, model)

    # Skor memakai fungsi bersama. Kandidat = menu_tersedia dari PAYLOAD.
    skor = H.skor_penuh(keranjang, konteks, model, kandidat=sah)
    urut = sorted(skor.items(), key=lambda kv: (-kv[1], kv[0]))

    # Saring SELURUH daftar dulu (P1 bisa membuang peringkat atas), baru potong
    # ke k, supaya hasil tidak kurang dari k padahal masih ada kandidat sah.
    # saring_tersedia TIDAK dipanggil: penyaringan ketersediaan sudah dilakukan
    # backend lewat menu_tersedia (temuan 1 di docstring modul).
    lolos = aturan_p1.saring([c for c, _ in urut], keranjang, menu)[:k]
    skor_norm = _normalisasi_skor({c: skor[c] for c in lolos})

    varian = _varian_terpilih(payload, lolos)
    rekomendasi = [
        {
            "menu_item_id": mid,
            "menu_variant_id": varian.get(mid),
            "alasan": _alasan(mid, keranjang, konteks, model),
            "skor": round(skor_norm.get(mid, 0.0), 6),
        }
        for mid in lolos
    ]

    return {
        "rekomendasi": rekomendasi,
        "model_versi": _versi_model(model),
        "peringatan_konteks": list(laporan["peringatan"]),
    }


# ---------------------------------------------------------------------------
# Pemeriksaan manual
# ---------------------------------------------------------------------------
def muat_model_uji(seed: int = SEED, verbose: bool = True) -> dict:
    """Latih model untuk pemeriksaan/uji dari 99 hari pengembangan saja.

    Fungsi ini ada supaya uji kontrak dan ``main`` memakai jalur latih yang SAMA,
    dan supaya aturan "jangan sentuh holdout" ditegakkan di SATU tempat: holdout
    dipotong dengan ``hari[:-nh]`` tanpa pernah memanggil
    :func:`bagi_waktu.bagi_pengembangan_holdout` (yang masih menolak sampai R5).

    Args:
        seed: dicatat di model sebagai ``_seed``; latih_v2 sendiri deterministik
            (tidak ada RNG di jalur latih), jadi seed hanya dokumentasi jalur.
        verbose: cetak kemajuan.

    Returns:
        dict model terlatih, plus ``_uji_df``, ``_laporan_beban``, ``_seed``.
    """
    import beban_v2
    import bagi_waktu
    import data_v2
    import latih_v2 as L
    import muat

    def log(pesan: str) -> None:
        if verbose:
            print(pesan, flush=True)

    menu = muat.muat_menu()
    df = data_v2.muat_unit()
    hari = sorted(df["tanggal"].unique().tolist())
    nh = int(round(len(hari) * 0.2))
    hari_dev, hari_hold = hari[:-nh], hari[-nh:]
    log(f"hari total {len(hari)} | pengembangan {len(hari_dev)} "
        f"({hari_dev[0]} .. {hari_dev[-1]}) | holdout TIDAK disentuh {nh} hari "
        f"({hari_hold[0]} .. {hari_hold[-1]})")

    df_dev = df.loc[df["tanggal"].isin(hari_dev)].copy()
    if set(df_dev["tanggal"]) & set(hari_hold):
        raise ValueError("holdout bocor ke data pengembangan")

    lap = bagi_waktu.lipatan_berurutan(df_dev, n=5)[0]
    df_order = beban_v2.muat_order_waktu()
    oid = set(lap["df_latih"]["order_id"].tolist())
    df_o = df_order.loc[df_order["order_id"].isin(oid)]
    df_b, laporan_beban = L.lengkapi_beban(lap["df_latih"], df_o, 0.80)
    model = L.latih_model(df_b, menu)
    model["_uji_df"] = lap["df_uji"]
    model["_laporan_beban"] = laporan_beban
    model["_seed"] = seed
    log(f"model: aturan={model['n_aturan']} paket={model.get('n_paket')} "
        f"ambang={model['ambang_dapur']} "
        f"latih={lap['tanggal_latih']} uji={lap['tanggal_uji']}")
    return lengkapi_artefak(model)


def payload_contoh(menu: dict, keranjang=(), jumlah_orang: int = 4,
                   beban: int | None = 14, budget: int | None = None) -> dict:
    """Payload berbentuk kontrak untuk pemeriksaan manual dan uji.

    ``menu_tersedia`` dibentuk dari SELURUH menu, meniru keadaan backend yang
    mengirim semua menu tersedia. Uji yang menguji "menu habis" membuang entri
    dari daftar ini.
    """
    entri = []
    for m in sorted(menu):
        r = menu[m]
        try:
            harga = int(float(r.get("harga") or 0))
        except (TypeError, ValueError):
            harga = 0
        entri.append({
            "menu_item_id": m,
            "nama": r["nama"],
            "kategori": r["kategori"],
            "tag": r.get("tag", ""),
            "varian": [{"id": f"{m}-v1", "nama": "biasa", "harga": harga or 20000}],
        })
    payload = {
        "jumlah_orang": jumlah_orang,
        "keranjang": [{"menu_item_id": m, "menu_variant_id": None, "jumlah": 1}
                      for m in sorted(keranjang)],
        "preferensi": [],
        "waktu": None,
        "menu_tersedia": entri,
    }
    if beban is not None:
        payload["jumlah_pesanan_aktif"] = beban
    if budget is not None:
        payload["budget_per_orang"] = budget
    return payload


def main() -> None:
    """Panggilan manual dengan payload contoh, untuk memeriksa bentuk keluaran."""
    import time

    model = muat_model_uji()
    menu = model["menu"]
    contoh = model["_uji_df"].iloc[0]

    print("\n=== rekomendasi_api: panggilan manual ===")
    payload = payload_contoh(menu, contoh["items"], int(contoh["jumlah_orang"]))
    print(f"keranjang contoh ({len(payload['keranjang'])} item): "
          f"{[b['menu_item_id'] for b in payload['keranjang']]}")
    keluar = recommend(payload, model)
    print(json.dumps(keluar, indent=2, ensure_ascii=False))

    print("\n--- tanpa beban: gerbang tertutup, peringatan muncul ---")
    p2 = {k: v for k, v in payload.items() if k != "jumlah_pesanan_aktif"}
    k2 = recommend(p2, model)
    print(f"  jumlah saran: {len(k2['rekomendasi'])}")
    print(f"  peringatan  : {k2['peringatan_konteks']}")

    print("\n--- menu_tersedia kosong: harus ValueError ---")
    try:
        recommend(dict(payload, menu_tersedia=[]), model)
        print("  LOLOS (SALAH, seharusnya ValueError)")
    except ValueError as e:
        print(f"  ditolak benar -> {e}")

    print("\n--- latensi 200 panggilan ---")
    lat = []
    for i in range(200):
        row = model["_uji_df"].iloc[i]
        p = payload_contoh(menu, row["items"], int(row["jumlah_orang"]))
        t0 = time.perf_counter()
        recommend(p, model)
        lat.append((time.perf_counter() - t0) * 1000)
    lat.sort()
    print(f"  p50={lat[100]:.2f} ms  p95={lat[190]:.2f} ms  p99={lat[197]:.2f} ms")


if __name__ == "__main__":
    main()
