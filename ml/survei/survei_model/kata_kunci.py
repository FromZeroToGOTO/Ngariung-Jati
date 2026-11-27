"""Aturan kata kunci per kategori (disusun dari data LATIH saja; data uji tidak dilihat).

Dipakai sendiri atau digabung dengan model (lihat gabungan.py). Teks dikecilkan dulu.
"""
from __future__ import annotations

import re

import numpy as np

from .data import KATEGORI

_B = r"(?<![a-z])"  # awal kata
POLA: dict[str, str] = {
    "rasa_makanan": (
        _B + r"(rasa|rasanya|enak|enk|enaak|uenak|lezat|lezaat|nikmat|mantap\w* rasa|gurih|hambar|asin|keasinan|manis|"
        r"kemanisan|pedas|pedes|pedesnya|bumbu|bumbunya|alot|keras|empuk|juicy|matang|mateng|gosong|amis|basi|dingin|"
        r"porsi|porsinya|makanan|makananya|makanannya|masakan|masakannya|menu|menunya|ayam|ayamnya|bakakak|nila|gurame|"
        r"gurami|ikan|belut|karedok|sayur|sambal|sambel|sambelnya|sambalnya|nasi|nasinya|liwet|tahu|tempe|lalapan|"
        r"pepes|sop|sup|es\b|minuman|minumannya|kopi|jus|kelapa|cumi|udang|bebek|daging|juara|recommended menu|"
        r"cita rasa|citarasa|seger|segar|fresh|kriuk|krispi|crispy|garing|lembut)"
    ),
    "waktu_tunggu": (
        _B + r"(lama|lamaa+|lamanya|kelamaan|nunggu|menunggu|tunggu|ditunggu|antri|antre|ngantri|ngantre|antrian|"
        r"antrean|waiting|waitinglist|lelet|lambat|sejam|setengah jam|\d+ ?(menit|mnt|jam)\b|cepat|cepet|gercep|sat set|"
        r"keluar(nya)? (cepat|lama)|datang(nya)? lama|ga dateng|belum dateng|keburu)"
    ),
    "pelayanan": (
        _B + r"(pelayan|pelayanan|pelayanannya|layanan|ramah|keramahan|jutek|judes|ketus|cuek|kasar|sopan|"
        r"waiter|waitress|staf|staff|karyawan|karyawannya|pegawai|kasir|kasirnya|servis|service|serpis|"
        r"pramusaji|mas mas|mba mba|mbak|teteh|aa|akang|salah pesan|pesanan salah|salah (kasih|antar)|terlewat|"
        r"kelewat|reservasi|booking|respon|responsif|sigap|tanggap|tukang parkir|sdm|dilayani|melayani|handle|menghandle|"
        r"pesanan|pesenan|psnan|ketuker|tertukar|ga datang|gak datang|tidak datang|ga disiapin|dibereskan|"
        r"tidak sesuai|ga sesuai pesan|nyolot)"
    ),
    "harga": (
        _B + r"(harga|harganya|mahal|kemahalan|murah|murmer|terjangkau|worth|sepadan|sebanding|ppn|pajak|tagihan|"
        r"bill|bayar|dibayar|kembalian|budget|kantong|kantor|ratusan ribu|pricey|price|mursh|ekonomis)"
    ),
    "suasana_tempat": (
        _B + r"(suasana|suasananya|pemandangan|view|viewnya|sawah|sejuk|adem|asri|gerah|panas|sempit|luas|"
        r"ramai|rame|penuh|berisik|bising|asap|rokok|merokok|saung|lesehan|nyaman|kenyamanan|tempat(nya)?|cozy|"
        r"estetik|aesthetic|instagramable|alam|angin|pohon|kolam|outdoor|indoor|homey|tenang|syahdu|sunda banget|"
        r"tradisional|interior|dekorasi|musik)"
    ),
    "fasilitas_kebersihan": (
        _B + r"(parkir|parkiran|parkirnya|toilet|toiletnya|wc|kamar mandi|mushola|musholla|musola|mushala|"
        r"bersih|kebersihan|kotor|jorok|lalat|lengket|bau|kecoa|tikus|semut|wastafel|cuci tangan|fasilitas|ga dilap|"
        r"tempat sampah|sampah|area bermain|playground|kursi bayi)"
    ),
    "lokasi_akses": (
        _B + r"(lokasi(nya)? (strategis|jauh|dekat|deket|terpencil|pelosok|susah|mudah)|akses|aksesnya|pintu tol|exit tol|"
        r"keluar tol|dekat tol|deket tol|gerbang tol|jalan(nya|an)? (sempit|rusak|kecil|masuk|berlubang|macet|nanjak)|"
        r"macet|rute|maps|gmaps|sinyal|nyasar|strategis|pinggir jalan|jauh (bgt|banget|bener|sekali|juga)|"
        r"jauh dari (kota|tol|pusat|jalan)|tengah kota|perjalanan|\d+ ?jam (perjalanan|dari)|tersembunyi|petunjuk arah|"
        r"pakai motor|naik motor|bawa mobil)"
    ),
}
_RE = {k: re.compile(v) for k, v in POLA.items()}
# "lainnya" juga dipakai untuk menu habis/kosong (Kamus_Kategori), boleh bersama kategori lain
_MENU_HABIS = re.compile(_B + r"(habis|abis|kosong|sold ?out|terbatas|ga ada stok|tidak tersedia|ga kebagian)")
# frasa yang mengecoh: "ramah di kantong" = harga, bukan pelayanan
_GANTI = [(re.compile(r"ramah (di|d|dg|dengan)? ?kantong"), "harga terjangkau")]


def tandai(teks: str) -> list[str]:
    """Kategori yang cocok untuk satu teks. Tanpa kecocokan -> ['lainnya']."""
    t = teks.lower()
    for pola, ganti in _GANTI:
        t = pola.sub(ganti, t)
    hasil = [k for k, r in _RE.items() if r.search(t)]
    if _MENU_HABIS.search(t):
        hasil.append("lainnya")
    return hasil or ["lainnya"]


def matriks(teks_list) -> np.ndarray:
    """Matriks 0/1 (n x 8) dengan urutan kolom = KATEGORI."""
    out = np.zeros((len(teks_list), len(KATEGORI)), dtype=int)
    for i, t in enumerate(teks_list):
        for k in tandai(t):
            out[i, KATEGORI.index(k)] = 1
    return out
