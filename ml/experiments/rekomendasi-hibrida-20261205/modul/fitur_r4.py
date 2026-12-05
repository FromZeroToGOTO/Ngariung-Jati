"""fitur_r4.py: mesin fitur & skor cepat untuk tahap R4.

KENAPA MODUL INI ADA
Implementasi referensi (`kontekstual_v2.skor_kontekstual` dan
`hibrida_v2.skor_asosiasi`) memanggil `kontekstual.daftar_paket` untuk SETIAP
menu dan SETIAP keranjang, sehingga biayanya jadi 1,9 detik per keranjang.
Terukur: satu lipatan 1.912 keranjang x 7 kandidat x 20 titik grid x 3 lipatan
dalam = puluhan jam. Itu tidak bisa dijalankan.

Modul ini TIDAK mengubah berkas lama. Ia membangun ulang jalur skor yang SAMA
dengan indeks pra-hitung, lalu membuktikan kesamaannya lewat
`uji_paritas_referensi` (paritas diuji pada keranjang acak terhadap fungsi
referensi, nilai harus sama sampai 1e-12). Kalau paritas gagal, pemanggil wajib
berhenti; angka dari jalur cepat tidak boleh dipakai.

YANG DIPERCEPAT
1. Indeks paket per menu, dibangun sekali per lipatan (`IndeksPaket`).
2. Indeks aturan per anteseden, dibangun sekali per lipatan (`IndeksAturan`).
3. Skor kontekstual dihitung sebagai vektor numpy berurutan abjad menu
   (`matriks_kontekstual`), bukan per menu.

YANG TIDAK BERUBAH
Definisi skor, komponen, filter P1, dan filter tersedia tetap milik modul lama.
Modul ini hanya mengubah CARA menghitung, bukan APA yang dihitung.
"""

from __future__ import annotations

import itertools
import pathlib
import sys
from collections import defaultdict
from functools import lru_cache

import numpy as np
import pandas as pd

_MDL = pathlib.Path(__file__).resolve().parent
_AKAR = _MDL.parent
for _p in (str(_MDL),):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import apriori  # noqa: E402
import aturan as aturan_p1  # noqa: E402
import beban_v2  # noqa: E402
import kontekstual  # noqa: E402
import kontekstual_v2 as K  # noqa: E402

#: Seed tunggal untuk seluruh keacakan tahap R4.
SEED_R4 = 20261129

#: Batas bucket jam, SAMA dengan `baseline_v2` supaya C2 sebanding dengan B3.
BATAS_JAM = (11, 14)

#: Batas bucket ukuran grup, SAMA dengan `baseline_v2`.
BATAS_GRUP = (3, 5)

#: Ambang pemangkasan aturan untuk C5, ditetapkan SEBELUM hasil dilihat.
LIFT_MIN_C5 = 1.1

#: Maksimum aturan per konsekuen untuk C5, ditetapkan SEBELUM hasil dilihat.
MAKS_ATURAN_PER_KONSEKUEN_C5 = 20

#: Parameter Apriori, SAMA dengan `latih_v2.PARAM_BAKU`.
MIN_SUPPORT = 0.005
MIN_CONFIDENCE = 0.1
MAX_LEN = 3

#: Kuantil ambang beban, SAMA dengan `latih_v2.PARAM_BAKU`.
KUANTIL_AMBANG = 0.80

#: Komponen kontekstual C1 (model R3). `preferensi` TETAP ikut walau selalu nol,
#: karena penyebutnya len(komponen) dan mengeluarkannya akan membesarkan
#: komponen lain (jebakan R1 yang sudah terbukti).
KOMPONEN_C1 = ("cepat_saji", "preferensi", "andalan", "paket")


# ---------------------------------------------------------------------------
# 1. urutan kolom tetap
# ---------------------------------------------------------------------------
def urutan_menu(menu: dict[str, dict]) -> list[str]:
    """Urutan kolom tetap: abjad menu_id.

    Urutan ini yang membuat seri bisa dipecah dengan tie-break eksplisit
    ``(-skor, menu_id)``: karena kolom sudah abjad, argsort stabil otomatis
    memecah seri menurut menu_id. TANPA ini, hasil bergantung urutan dict.

    Raises:
        ValueError: bila menu kosong.
    """
    if not menu:
        raise ValueError("menu kosong; urutan kolom tidak bisa ditetapkan")
    return sorted(menu)


def _bucket_jam(jam: int) -> str:
    """Bucket jam, identik dengan `baseline_v2._bucket_jam`."""
    if jam < BATAS_JAM[0]:
        return "pagi"
    if jam < BATAS_JAM[1]:
        return "siang"
    return "sore"


def _bucket_grup(n: int) -> str:
    """Bucket ukuran grup, identik dengan `baseline_v2._bucket_grup`."""
    if n <= BATAS_GRUP[0]:
        return "kecil"
    if n <= BATAS_GRUP[1]:
        return "sedang"
    return "besar"


# ---------------------------------------------------------------------------
# 2. indeks paket dan indeks aturan
# ---------------------------------------------------------------------------
class IndeksPaket:
    """Indeks paket grup per menu, padanan cepat `kontekstual.skor_paket_grup`.

    Dibangun dari daftar aturan yang SAMA. Kalau daftar aturan dipangkas (C5),
    indeks ini ikut berubah, sesuai maksud pemangkasan.

    Args:
        aturan_itemset: list aturan dari `apriori.cari_aturan_itemset`.
    """

    def __init__(self, aturan_itemset) -> None:
        if aturan_itemset is None:
            raise ValueError("aturan_itemset None; tidak boleh default diam-diam")
        self.paket: tuple[frozenset, ...] = tuple(kontekstual.daftar_paket(aturan_itemset))
        self._per_menu: dict[str, tuple[frozenset, ...]] = {}
        akum: dict[str, list[frozenset]] = defaultdict(list)
        for p in self.paket:
            for m in sorted(p):
                akum[m].append(p)
        for m in sorted(akum):
            self._per_menu[m] = tuple(akum[m])

    def skor(self, menu_id: str, keranjang: set[str]) -> float:
        """Nilai paket untuk satu kandidat; padanan `kontekstual.skor_paket_grup`."""
        if menu_id in keranjang:
            return 0.0
        terbaik = 0.0
        for p in self._per_menu.get(menu_id, ()):
            if (p == frozenset(kontekstual.PAKET_BAKAKAK)
                    and kontekstual.PEMICU_PAKET_BAKAKAK not in keranjang):
                continue
            irisan = len(p & keranjang)
            if irisan == 0:
                continue
            nilai = irisan / len(p)
            if nilai > terbaik:
                terbaik = nilai
        return terbaik


class IndeksAturan:
    """Indeks aturan per anteseden, padanan cepat `hibrida_v2.skor_asosiasi`.

    PENTING: agregasi bawaan menjumlahkan ``confidence``, BUKAN ``kekuatan``.
    Sudah diverifikasi paritasnya terhadap `hibrida_v2.skor_asosiasi`.

    Args:
        aturan_itemset: list aturan.
        agregasi: ``"jumlah"`` (C1) atau ``"noisy_or"`` (C4).
    """

    AGREGASI_SAH = ("jumlah", "noisy_or")

    def __init__(self, aturan_itemset, agregasi: str = "jumlah") -> None:
        if aturan_itemset is None:
            raise ValueError("aturan_itemset None; tidak boleh default diam-diam")
        if agregasi not in self.AGREGASI_SAH:
            raise ValueError(f"agregasi tidak dikenal: {agregasi!r}, "
                             f"pilihan {self.AGREGASI_SAH}")
        self.agregasi = agregasi
        akum: dict[frozenset, list[tuple[str, float]]] = defaultdict(list)
        for a in aturan_itemset:
            akum[frozenset(a["anteseden"])].append(
                (a["konsekuen"], float(a["confidence"]))
            )
        self._idx: dict[frozenset, tuple[tuple[str, float], ...]] = {
            k: tuple(sorted(v, key=lambda kv: (kv[0], kv[1]))) for k, v in akum.items()
        }

    def mentah(self, keranjang: set[str], maks_ante: int = MAX_LEN) -> dict[str, float]:
        """Skor mentah per konsekuen, belum dinormalkan.

        ``jumlah``: jumlah confidence seluruh aturan yang antesedennya himpunan
        bagian keranjang. ``noisy_or``: ``1 - prod(1 - confidence)``.
        """
        if maks_ante < 1:
            raise ValueError(f"maks_ante harus >= 1, bukan {maks_ante!r}")
        if self.agregasi == "jumlah":
            skor: dict[str, float] = defaultdict(float)
            urut = sorted(keranjang)
            for panjang in range(1, min(maks_ante, len(urut)) + 1):
                for komb in itertools.combinations(urut, panjang):
                    for kons, konf in self._idx.get(frozenset(komb), ()):
                        if kons not in keranjang:
                            skor[kons] += konf
            return dict(skor)

        # noisy_or: mulai dari 1,0 lalu dikalikan (1 - konf) tiap aturan yang kena
        sisa: dict[str, float] = defaultdict(lambda: 1.0)
        urut = sorted(keranjang)
        for panjang in range(1, min(maks_ante, len(urut)) + 1):
            for komb in itertools.combinations(urut, panjang):
                for kons, konf in self._idx.get(frozenset(komb), ()):
                    if kons not in keranjang:
                        sisa[kons] *= (1.0 - konf)
        return {kons: 1.0 - v for kons, v in sisa.items()}


# ---------------------------------------------------------------------------
# 3. pemangkasan aturan (C5)
# ---------------------------------------------------------------------------
def pangkas_aturan(
    aturan_itemset,
    lift_min: float = LIFT_MIN_C5,
    maks_per_konsekuen: int = MAKS_ATURAN_PER_KONSEKUEN_C5,
) -> list[dict]:
    """Pangkas aturan: ``lift >= lift_min`` dan maksimum N aturan per konsekuen.

    Pemilihan N teratas per konsekuen memakai urutan deterministik
    ``(-kekuatan, -confidence, konsekuen, anteseden terurut)``. Tie-break
    eksplisit ini wajib: tanpa itu urutan bergantung pada urutan penyisipan yang
    berasal dari iterasi himpunan, dan hasilnya berubah antar jalan.

    Args:
        aturan_itemset: list aturan penuh.
        lift_min: ambang lift minimum.
        maks_per_konsekuen: batas aturan per konsekuen.

    Returns:
        list aturan terpangkas, urutan deterministik.

    Raises:
        ValueError: bila masukan None atau batas tidak sah.
    """
    if aturan_itemset is None:
        raise ValueError("aturan_itemset None")
    if maks_per_konsekuen < 1:
        raise ValueError(f"maks_per_konsekuen harus >= 1, bukan {maks_per_konsekuen!r}")
    if lift_min is None:
        raise ValueError("lift_min None")

    lolos = [a for a in aturan_itemset if float(a["lift"]) >= float(lift_min)]
    kunci = lambda a: (-float(a["kekuatan"]), -float(a["confidence"]),
                       a["konsekuen"], tuple(sorted(a["anteseden"])))
    lolos.sort(key=kunci)

    per_kons: dict[str, int] = defaultdict(int)
    hasil: list[dict] = []
    for a in lolos:
        k = a["konsekuen"]
        if per_kons[k] >= maks_per_konsekuen:
            continue
        per_kons[k] += 1
        hasil.append(a)
    return hasil


# ---------------------------------------------------------------------------
# 4. popularitas kondisional (C2)
# ---------------------------------------------------------------------------
def popularitas_kondisional(df_latih: pd.DataFrame,
                            urut: list[str]) -> dict[tuple, np.ndarray]:
    """Vektor popularitas per sel (bucket grup, bucket jam), dari data latih saja.

    Definisi sel: ``(bucket_grup(jumlah_orang), bucket_jam(jam))``. Dipilih
    kombinasi dua kolom ini karena keduanya tersedia di payload /ai/recommend.
    Sel kosong diisi vektor nol dan dihitung di laporan; penanganan jatuh ke
    popularitas global dilakukan pemanggil secara EKSPLISIT, bukan diam-diam.

    Args:
        df_latih: DataFrame latih lipatan (kolom items, jumlah_orang, jam).
        urut: urutan kolom tetap.

    Returns:
        ``{(bucket_grup, bucket_jam): np.ndarray(len(urut))}`` bernilai fraksi
        keranjang yang memuat menu tersebut.
    """
    for kol in ("items", "jumlah_orang", "jam"):
        if kol not in df_latih.columns:
            raise ValueError(f"df_latih tidak punya kolom {kol}")
    if not urut:
        raise ValueError("urut kosong")

    posisi = {m: i for i, m in enumerate(urut)}
    akum: dict[tuple, np.ndarray] = {}
    cacah: dict[tuple, int] = defaultdict(int)
    for row in df_latih.itertuples(index=False):
        sel = (_bucket_grup(int(row.jumlah_orang)), _bucket_jam(int(row.jam)))
        if sel not in akum:
            akum[sel] = np.zeros(len(urut), dtype=np.float64)
        for m in sorted(row.items):
            akum[sel][posisi[m]] += 1.0
        cacah[sel] += 1
    for sel in sorted(akum):
        akum[sel] /= float(cacah[sel])
    return akum


def vektor_popularitas_global(df_latih: pd.DataFrame, urut: list[str]) -> np.ndarray:
    """Vektor popularitas global (fraksi keranjang) dari data latih saja."""
    posisi = {m: i for i, m in enumerate(urut)}
    v = np.zeros(len(urut), dtype=np.float64)
    for isi in df_latih["items"]:
        for m in sorted(isi):
            v[posisi[m]] += 1.0
    n = len(df_latih)
    if n == 0:
        raise ValueError("df_latih kosong")
    return v / float(n)


# ---------------------------------------------------------------------------
# 5. beban dapur untuk inferensi
# ---------------------------------------------------------------------------
class BebanInferensi:
    """Beban dapur point-in-time untuk keranjang yang akan diprediksi.

    KENAPA AMAN DARI KEBOCORAN
    ``BebanPointInTime.jumlah_pesanan_aktif`` hanya menghitung order dengan
    ``masuk < t`` DAN ``siap > t``, dan mengeluarkan kunjungan sendiri. Sudah
    diverifikasi: hasilnya IDENTIK dengan membuang seluruh order yang
    ``masuk >= t`` sebelum menghitung. Jadi nilainya hanya bergantung pada
    informasi yang memang sudah ada di dapur pada saat ``t``, yaitu kondisi yang
    dibaca live oleh endpoint. Ini bukan kebocoran; ini fitur point-in-time.

    Parameter yang DIPELAJARI (ambang_dapur) tetap hanya boleh berasal dari data
    latih lipatan; lihat `jalankan_r4`.

    Args:
        df_order: keluaran `beban_v2.muat_order_waktu` untuk periode yang boleh
            dibaca (di R4: seluruh data pengembangan; fungsinya tetap memotong
            sendiri di ``masuk < t``).
        peta_masuk: ``{order_id: menit_epoch}``.
        peta_kunjungan: ``{order_id: kunjungan_id}``.
    """

    def __init__(self, df_order: pd.DataFrame) -> None:
        if df_order is None or len(df_order) == 0:
            raise ValueError("df_order kosong; beban tidak bisa dihitung")
        self._b = beban_v2.BebanPointInTime(df_order)
        self.peta_masuk: dict[int, int] = dict(
            zip(df_order["order_id"].astype(str), df_order["masuk"].astype(int))
        )
        self.peta_kunjungan: dict[int, int] = dict(
            zip(df_order["order_id"].astype(str), df_order["kunjungan_id"].astype(str))
        )

    def beban(self, order_id: int) -> int:
        """Beban dapur saat order ``order_id`` masuk, kunjungan sendiri dikeluarkan."""
        oid = str(order_id)
        if oid not in self.peta_masuk:
            raise ValueError(f"order_id {oid} tidak ada di data beban")
        return self._b.jumlah_pesanan_aktif(
            int(self.peta_masuk[oid]), self.peta_kunjungan[oid])


# ---------------------------------------------------------------------------
# 6. matriks komponen
# ---------------------------------------------------------------------------
@lru_cache(maxsize=200_000)
def menit_dari_iso(waktu: str) -> int:
    """Ubah stempel ISO-8601 payload menjadi menit epoch (cache).

    Raises:
        ValueError: bila stempel tidak bisa diurai atau bukan string.
    """
    if not isinstance(waktu, str):
        raise ValueError(f"waktu harus string ISO-8601, bukan {type(waktu).__name__}")
    return beban_v2._ke_menit(waktu)


def periksa_payload(baris: dict) -> None:
    """Pastikan field yang dijanjikan /ai/recommend benar-benar ada.

    Raises:
        ValueError: bila field wajib tidak ada atau bertipe salah.
    """
    if baris is None:
        raise ValueError("baris konteks None; payload /ai/recommend wajib")
    for kol in ("tipe_hari", "jam", "jumlah_orang", "waktu"):
        if kol not in baris:
            raise ValueError(
                f"payload tidak memuat {kol!r}; fitur R4 wajib tersedia di "
                f"/ai/recommend (jumlah_orang, waktu)"
            )
    if baris["waktu"] is None:
        raise ValueError("payload['waktu'] None; beban dapur tidak bisa dihitung")
    int(baris["jam"])
    int(baris["jumlah_orang"])


def matriks_kontekstual(
    daftar_keranjang: list[set[str]],
    daftar_konteks: list[dict],
    urut: list[str],
    menu: dict[str, dict],
    indeks_paket: IndeksPaket,
    ambang_dapur: float,
    komponen: tuple[str, ...] = KOMPONEN_C1,
) -> np.ndarray:
    """Matriks (n_keranjang, n_menu) skor kontekstual, padanan cepat referensi.

    Args:
        daftar_keranjang: keranjang TANPA target per kasus.
        daftar_konteks: dict hasil `kontekstual_v2.bangun_konteks` per kasus.
        urut: urutan kolom tetap.
        menu: peta menu.
        indeks_paket: indeks paket lipatan.
        ambang_dapur: ambang gerbang cepat-saji.
        komponen: komponen aktif.

    Returns:
        np.ndarray float64 (n, len(urut)) bernilai 0..1.

    Raises:
        ValueError: bila panjang masukan tidak cocok atau komponen kosong.
    """
    if not komponen:
        raise ValueError("komponen kosong; skor kontekstual tidak bisa dihitung")
    if len(daftar_keranjang) != len(daftar_konteks):
        raise ValueError(
            f"panjang tidak cocok: {len(daftar_keranjang)} keranjang vs "
            f"{len(daftar_konteks)} konteks"
        )

    # bagian yang tidak bergantung keranjang dihitung sekali
    statis = np.zeros(len(urut), dtype=np.float64)
    for i, mid in enumerate(urut):
        if "andalan" in komponen:
            statis[i] += kontekstual.skor_andalan(mid, menu)
    bagi = float(len(komponen))

    hasil = np.empty((len(daftar_keranjang), len(urut)), dtype=np.float64)
    for b, (ker, kon) in enumerate(zip(daftar_keranjang, daftar_konteks)):
        dasar = statis.copy()
        if "cepat_saji" in komponen:
            bd = kon.get("beban_dapur")
            if bd is not None and ambang_dapur is not None and float(bd) >= float(ambang_dapur):
                for i, mid in enumerate(urut):
                    if menu[mid].get("kelas_masak") == K.KELAS_CEPAT:
                        dasar[i] += 1.0
        if "preferensi" in komponen:
            pref = kon.get("preferensi") or []
            if pref:
                for i, mid in enumerate(urut):
                    dasar[i] += kontekstual.skor_preferensi(mid, menu, pref)
        if "paket" in komponen:
            for i, mid in enumerate(urut):
                dasar[i] += indeks_paket.skor(mid, ker)
        hasil[b] = dasar / bagi
    return hasil


def matriks_asosiasi(
    daftar_keranjang: list[set[str]],
    urut: list[str],
    indeks_aturan: IndeksAturan,
    maks_ante: int = MAX_LEN,
) -> np.ndarray:
    """Matriks (n, n_menu) skor asosiasi TERNORMALKAN 0..1, padanan `skor_penuh`.

    Normalisasi yang dipakai SAMA dengan referensi: bagi dengan puncak skor
    mentah di keranjang itu, bila puncaknya > 0.

    Raises:
        ValueError: bila indeks_aturan None.
    """
    if indeks_aturan is None:
        raise ValueError("indeks_aturan None")
    posisi = {m: i for i, m in enumerate(urut)}
    hasil = np.zeros((len(daftar_keranjang), len(urut)), dtype=np.float64)
    for b, ker in enumerate(daftar_keranjang):
        mentah = indeks_aturan.mentah(ker, maks_ante)
        if not mentah:
            continue
        puncak = max(mentah.values())
        if puncak <= 0:
            continue
        for mid, nilai in mentah.items():
            j = posisi.get(mid)
            if j is not None:
                hasil[b, j] = nilai / puncak
    return hasil


def normalisasi_peringkat(m: np.ndarray) -> np.ndarray:
    """Normalisasi peringkat per baris ke 0..1 (untuk C3).

    Peringkat 0 = skor terendah, (n-1) = skor tertinggi, dibagi (n-1). Seri
    dipecah dengan konvensi yang SAMA dengan pemeringkatan lain di proyek:
    ``(-skor, menu_id)``, yaitu menu_id lebih kecil menang. Karena urutan kolom
    sudah abjad, argsort STABIL pada ``-m`` menaruh kolom ber-indeks lebih kecil
    di depan pada skor yang sama, sehingga ia memperoleh peringkat lebih tinggi.
    Tanpa arah tie-break yang eksplisit, normalisasi peringkat bisa membalik
    urutan seri dan hasilnya berbeda antar jalan.

    Args:
        m: matriks 2 dimensi.

    Returns:
        np.ndarray bentuk sama, nilai 0..1.

    Raises:
        ValueError: bila matriks bukan 2 dimensi atau hanya punya 1 kolom.
    """
    if m.ndim != 2:
        raise ValueError(f"matriks harus 2 dimensi, bukan {m.ndim}")
    if m.shape[1] < 2:
        raise ValueError("normalisasi_peringkat butuh minimal 2 kolom")
    n = m.shape[1]
    urut_turun = np.argsort(-m, axis=1, kind="stable")
    peringkat = np.empty_like(m)
    baris = np.arange(m.shape[0])[:, None]
    peringkat[baris, urut_turun] = np.arange(n - 1, -1, -1, dtype=np.float64)[None, :]
    return peringkat / float(n - 1)


# ---------------------------------------------------------------------------
# 7. pencampuran dan pemeringkatan
# ---------------------------------------------------------------------------
def saring_legal(
    daftar_keranjang: list[set[str]], urut: list[str], menu: dict[str, dict]
) -> np.ndarray:
    """Mask boolean (n, n_menu): True bila kandidat boleh disarankan untuk baris itu.

    Memakai fungsi filter yang SAMA dengan baseline:
    ``kontekstual.saring_tersedia`` lalu ``aturan.saring``. Karena keduanya
    hanya bergantung keranjang dan menu (bukan skor), mask bisa dihitung sekali
    per keranjang dan dipakai ulang untuk semua titik bobot.
    """
    hasil = np.zeros((len(daftar_keranjang), len(urut)), dtype=bool)
    for b, ker in enumerate(daftar_keranjang):
        kandidat = K.saring_tersedia(list(urut), menu)
        lolos = set(aturan_p1.saring(kandidat, ker, menu))
        for i, mid in enumerate(urut):
            hasil[b, i] = mid in lolos
    return hasil


def urutkan_skor(
    skor: np.ndarray, mask_legal: np.ndarray, urut: list[str], k: int = 5
) -> list[list[str]]:
    """Peringkatkan satu matriks skor menjadi daftar saran, tanpa pencampuran.

    Dipakai kandidat yang skornya sudah berupa satu matriks jadi (B5), supaya ia
    tidak perlu memalsukan tiga komponen untuk memakai :func:`campur_dan_pilih`.

    Args:
        skor: matriks (n, M) skor per kandidat.
        mask_legal: mask (n, M) kandidat legal.
        urut: urutan kolom tetap.
        k: jumlah saran.

    Returns:
        list per baris berisi menu_id terurut.

    Raises:
        ValueError: bila bentuk tidak cocok atau k < 1.
    """
    if k < 1:
        raise ValueError(f"k harus >= 1, bukan {k!r}")
    if skor.ndim != 2 or mask_legal.ndim != 2:
        raise ValueError("skor dan mask_legal harus 2 dimensi")
    if skor.shape != mask_legal.shape:
        raise ValueError(f"bentuk tidak cocok: {skor.shape} vs {mask_legal.shape}")
    if skor.shape[1] != len(urut):
        raise ValueError(
            f"jumlah kolom skor {skor.shape[1]} != jumlah menu {len(urut)}"
        )

    gabung = np.where(mask_legal, skor, -np.inf)
    hasil: list[list[str]] = []
    for baris in gabung:
        # argsort stabil: seri dipecah oleh urutan kolom (abjad menu_id)
        idx = np.argsort(-baris, kind="stable")
        pilih = [int(j) for j in idx[:k] if np.isfinite(baris[j])]
        hasil.append([urut[j] for j in pilih])
    return hasil


def campur_dan_pilih(
    matriks_bobot: dict[str, np.ndarray],
    bobot: dict[str, float],
    mask_legal: np.ndarray,
    k: int = 5,
    urut: list[str] | None = None,
) -> list[list[str]]:
    """Campur komponen dengan bobot lalu ambil k teratas yang lolos filter.

    Args:
        matriks_bobot: ``{"popularitas": (n,M), "asosiasi": (n,M), "kontekstual": (n,M)}``.
        bobot: bobot (tidak harus sudah ternormalisasi; dicampur apa adanya seperti
            referensi, lalu pemeringkatan tidak terpengaruh skala).
        mask_legal: mask (n, M) kandidat legal.
        k: jumlah saran.
        urut: urutan kolom tetap, panjang M. WAJIB: tanpa ini kolom tidak bisa
            diterjemahkan kembali menjadi menu_id, dan menebaknya sebagai urutan
            dict akan gagal senyap.

    Returns:
        list per baris berisi menu_id terurut.

    Raises:
        ValueError: bila bentuk tidak cocok, bobot tidak sah, atau ``urut`` tidak
            sesuai jumlah kolom.
    """
    if k < 1:
        raise ValueError(f"k harus >= 1, bukan {k!r}")
    if urut is None:
        raise ValueError("urut None; urutan kolom menu wajib diberikan eksplisit")
    for nama in ("popularitas", "asosiasi", "kontekstual"):
        if nama not in matriks_bobot:
            raise ValueError(f"komponen {nama!r} tidak ada di matriks_bobot")
    total_bobot = sum(float(bobot.get(n, 0.0))
                      for n in ("popularitas", "asosiasi", "kontekstual"))
    if total_bobot <= 0:
        raise ValueError(f"total bobot harus > 0, bukan {total_bobot!r}")

    p = matriks_bobot["popularitas"]
    a = matriks_bobot["asosiasi"]
    c = matriks_bobot["kontekstual"]
    if not (p.shape == a.shape == c.shape == mask_legal.shape):
        raise ValueError(
            f"bentuk tidak cocok: {p.shape}, {a.shape}, {c.shape}, {mask_legal.shape}"
        )
    if p.shape[1] != len(urut):
        raise ValueError(
            f"jumlah kolom {p.shape[1]} != panjang urut {len(urut)}"
        )

    gabung = (float(bobot.get("popularitas", 0.0)) * p
              + float(bobot.get("asosiasi", 0.0)) * a
              + float(bobot.get("kontekstual", 0.0)) * c)
    gabung = np.where(mask_legal, gabung, -np.inf)

    hasil: list[list[str]] = []
    for baris in gabung:
        # argsort stabil: seri dipecah oleh urutan kolom (abjad menu_id)
        idx = np.argsort(-baris, kind="stable")
        pilih = [int(j) for j in idx[:k] if np.isfinite(baris[j])]
        hasil.append([urut[j] for j in pilih])
    return hasil


# ---------------------------------------------------------------------------
# 8. uji paritas terhadap implementasi referensi
# ---------------------------------------------------------------------------
def uji_paritas_referensi(
    menu: dict[str, dict],
    aturan_itemset,
    n_keranjang: int = 40,
    seed: int = SEED_R4,
) -> dict:
    """Buktikan jalur cepat menghasilkan angka yang SAMA dengan referensi.

    Kurva cepat hanya boleh dipakai bila uji ini lulus. Yang dibandingkan:
    1. `IndeksPaket.skor` vs `kontekstual.skor_paket_grup`.
    2. `IndeksAturan.mentah` (jumlah) vs `hibrida_v2.skor_asosiasi`.
    3. `matriks_kontekstual` vs `kontekstual_v2.skor_kontekstual` untuk 53 menu.

    Returns:
        dict berisi jumlah ketidakcocokan per butir dan status lulus.
    """
    import hibrida_v2 as H

    if menu is None or len(menu) == 0:
        raise ValueError("menu kosong")
    if aturan_itemset is None:
        raise ValueError("aturan_itemset None")

    urut = urutan_menu(menu)
    rng = np.random.default_rng(seed)
    idx_paket = IndeksPaket(aturan_itemset)
    idx_aturan = IndeksAturan(aturan_itemset, "jumlah")

    beda_paket = 0
    beda_asos = 0
    for _ in range(n_keranjang):
        ukuran = int(rng.integers(1, 10))
        ker = set(rng.choice(urut, size=ukuran, replace=False).tolist())
        for mid in urut:
            if abs(kontekstual.skor_paket_grup(mid, ker, aturan_itemset)
                   - idx_paket.skor(mid, ker)) > 1e-12:
                beda_paket += 1
        ref = H.skor_asosiasi(ker, aturan_itemset, MAX_LEN)
        cep = idx_aturan.mentah(ker, MAX_LEN)
        if set(ref) != set(cep):
            beda_asos += 1
        elif any(abs(ref[k] - cep[k]) > 1e-12 for k in ref):
            beda_asos += 1

    # paritas kontekstual penuh pada satu keranjang
    ker = set(urut[:6])
    ambang = 13.0
    beda_kontekstual = 0
    for beban in (None, 12, 13, 20):
        kon = K.bangun_konteks(4, None, beban, [])
        cepat = matriks_kontekstual([ker], [kon], urut, menu, idx_paket, ambang)[0]
        for i, mid in enumerate(urut):
            ref = K.skor_kontekstual(mid, ker, kon, menu, aturan_itemset, ambang,
                                     KOMPONEN_C1)
            if abs(ref - cepat[i]) > 1e-12:
                beda_kontekstual += 1

    lulus = (beda_paket == 0 and beda_asos == 0 and beda_kontekstual == 0)
    return {
        "lulus": bool(lulus),
        "n_keranjang_diuji": n_keranjang,
        "beda_paket": beda_paket,
        "beda_asosiasi": beda_asos,
        "beda_kontekstual": beda_kontekstual,
        "seed": seed,
    }


def main() -> None:
    """Uji kewajaran modul: paritas, pemangkasan, dan determinisme."""
    import data_v2
    import bagi_waktu
    import muat

    menu = muat.muat_menu()
    urut = urutan_menu(menu)
    df = data_v2.muat_unit()
    hari = sorted(df["tanggal"].unique().tolist())
    nh = int(round(len(hari) * 0.2))
    df_dev = df.loc[df["tanggal"].isin(hari[:-nh])].copy()
    lap = bagi_waktu.lipatan_berurutan(df_dev, n=5, embargo_hari=1)[0]

    print("=== fitur_r4: uji kewajaran ===")
    print(f"menu {len(menu)}, urutan kolom abjad, kolom pertama {urut[0]}")

    aturan_itemset = apriori.cari_aturan_itemset(
        [sorted(x) for x in lap["df_latih"]["items"]], MIN_SUPPORT, MIN_CONFIDENCE, MAX_LEN
    )
    print(f"aturan lipatan 1: {len(aturan_itemset):,}")

    print("\n--- paritas terhadap implementasi referensi ---")
    p = uji_paritas_referensi(menu, aturan_itemset)
    for k, v in p.items():
        print(f"  {k:20s} = {v}")
    if not p["lulus"]:
        raise AssertionError(f"PARITAS GAGAL: {p}")

    print("\n--- pemangkasan C5 ---")
    pk = pangkas_aturan(aturan_itemset)
    print(f"  sebelum: {len(aturan_itemset):,} | sesudah: {len(pk):,} "
          f"(lift >= {LIFT_MIN_C5}, maks {MAKS_ATURAN_PER_KONSEKUEN_C5}/konsekuen)")
    pk2 = pangkas_aturan(aturan_itemset)
    print(f"  determinisme pangkas: {[id(a) for a in pk] == [id(a) for a in pk2]}")
    dari_ulang = pangkas_aturan(aturan_itemset)
    sama = all(
        a["konsekuen"] == b["konsekuen"] and sorted(a["anteseden"]) == sorted(b["anteseden"])
        for a, b in zip(pk, dari_ulang)
    )
    print(f"  urutan hasil sama pada dua pemanggilan: {sama}")
    if not sama:
        raise AssertionError("pangkas_aturan tidak deterministik")

    print("\n--- agregasi noisy-OR vs jumlah ---")
    idx_j = IndeksAturan(aturan_itemset, "jumlah")
    idx_n = IndeksAturan(aturan_itemset, "noisy_or")
    ker = set(urut[:5])
    mj, mn = idx_j.mentah(ker), idx_n.mentah(ker)
    print(f"  jumlah   : n={len(mj)} puncak={max(mj.values()):.4f}")
    print(f"  noisy_or : n={len(mn)} puncak={max(mn.values()):.4f}")
    if max(mn.values()) > 1.0 + 1e-12:
        raise AssertionError(f"noisy-OR melebihi 1,0: {max(mn.values())}")
    print("  noisy-OR selalu <= 1,0 (batas benar): ya")

    print("\n--- normalisasi peringkat ---")
    m = np.array([[0.5, 0.1, 0.9, 0.9], [1.0, 1.0, 1.0, 1.0]])
    r = normalisasi_peringkat(m)
    print(f"  masukan {m.tolist()}")
    print(f"  peringkat {np.round(r, 3).tolist()}")
    print(f"  seri dipecah oleh urutan kolom: {r[0, 2] > r[0, 3]} (kolom 2 lebih tinggi)")
    if not (r[0, 2] > r[0, 3]):
        raise AssertionError("tie-break normalisasi peringkat salah arah")

    print("\n--- popularitas kondisional ---")
    pk_ = popularitas_kondisional(df_dev, urut)
    sel = sorted(pk_)
    print(f"  sel terisi: {len(sel)} dari maksimum 9")
    for s in sel:
        print(f"    {s}: puncak {urut[int(np.argmax(pk_[s]))]} = {pk_[s].max():.4f}")


if __name__ == "__main__":
    main()
