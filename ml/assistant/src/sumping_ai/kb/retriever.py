"""Retriever hibrida: kemiripan vektor (ChromaDB) + pencocokan leksikal nama menu dan topik.

Hasil vektor di bawah ambang skor dibuang. Jika tidak ada yang lolos dan tidak ada kecocokan
leksikal, hasilnya kosong, sehingga asisten menolak alih-alih mengarang.
"""

from __future__ import annotations

import logging
import re
import threading
from dataclasses import dataclass
from typing import Optional

from ..config import Settings
from .build_index import Chunk, KnowledgeIndex, build_chunks, slugify
from .menu import MenuCatalog

logger = logging.getLogger("sumping_ai.kb")

# Kata kunci (Indonesia + Inggris) -> slug topik di restaurant_info.md.
TOPIC_KEYWORDS: dict[str, tuple[str, ...]] = {
    "nama-dan-profil": ("restoran apa", "tentang restoran", "tentang warung", "sumping", "about the restaurant",
                        "what kind of restaurant", "kamu siapa", "who are you"),
    "alamat-dan-lokasi": ("alamat", "lokasi", "di mana", "dimana", "letak", "arah", "maps", "address", "location",
                          "where is", "where are", "directions"),
    "kontak": ("kontak", "whatsapp", "nomor wa", "no wa", "telepon", "telp", "instagram", "contact", "phone number",
               "hubungi"),
    "jam-buka": ("jam buka", "buka jam", "jam berapa", "jam operasional", "tutup", "buka hari", "opening hours",
                 "open hours", "what time", "close", "libur"),
    "fasilitas": ("fasilitas", "parkir", "mushola", "musala", "toilet", "wc", "baby chair", "kursi bayi", "sholat",
                  "salat", "facilities", "parking", "prayer", "restroom", "high chair", "wifi", "ac "),
    "area-dan-kapasitas": ("berapa meja", "jumlah meja", "kursi", "kapasitas", "indoor", "saung", "rombongan",
                           "gabung meja", "digabung", "menggabungkan meja", "meja gabungan", "lesehan", "outdoor",
                           "capacity", "seats", "large group"),
    "datang-dan-mendapat-meja": ("langsung duduk", "dapat meja", "mendapat meja", "penerima tamu", "walk in",
                                 "get a table"),
    "waiting-list-dan-antrean": ("waiting list", "daftar antre", "cara antre", "nomor antrean", "antre", "antri",
                                 "dipanggil", "dilewati", "telat dipanggil", "masuk sebagian", "masuk dulu",
                                 "belum lengkap", "queue", "wait list"),
    "cara-memesan": ("cara pesan", "cara memesan", "cara order", "pesan", "memesan", "order", "scan", "qr", "pin",
                     "menu digital", "waiters", "pelayan", "how to order", "how do i order"),
    "pesan-sambil-antre-pre-order": ("pre-order", "pre order", "preorder", "pesan duluan", "pesan dulu",
                                     "pesan sambil antre", "pesan sambil antri", "pesan sambil nunggu",
                                     "sambil menunggu", "sambil antre", "sambil antri", "order ahead"),
    # Sengaja tanpa "batal"/"cancel"/"nggak jadi" polos: itu juga dipakai untuk booking dan antrean.
    "menghapus-atau-membatalkan-pesanan": ("batalkan pesanan", "batalin pesanan", "batal pesan", "pesanan batal",
                                           "membatalkan pesanan", "membatalkan menu", "batalkan menu", "batalin menu",
                                           "hapus menu", "hapus pesanan", "menghapus menu", "menghapus pesanan",
                                           "salah pesan", "salah pencet", "tidak jadi pesan", "nggak jadi pesan",
                                           "gak jadi pesan", "cancel order", "cancel my order", "cancel a dish"),
    "memanggil-pelayan": ("panggil pelayan", "panggil waiters", "panggil waiter", "memanggil pelayan",
                          "call waiter", "call a waiter", "butuh bantuan", "minta bantuan"),
    # QRIS warung (sejak 9 Des) dibayar dari e-wallet/m-banking, lalu diperiksa kasir sebelum tagihan lunas.
    "pembayaran": ("bayar", "pembayaran", "qris", "split bill", "tagihan", "bill", "kasir", "patungan", "pay",
                   "payment", "lunas", "transfer", "e-wallet", "ewallet", "m-banking", "mobile banking", "gopay",
                   "ovo", "shopeepay"),
    "pajak-dan-biaya-tambahan": ("pajak", "ppn", "tax", "service charge", "biaya layanan", "biaya tambahan"),
    "survei-dan-ulasan-menu": ("survei", "survey", "ulasan", "review", "rating", "bintang", "kritik",
                               "kritik dan saran", "feedback", "testimoni"),
    "booking": ("booking", "reservasi", "reserve", "reservation", "book a table", "pesan tempat", "dp", "uang muka",
                "toleransi"),
    "saat-ramai": ("ramai", "weekend", "akhir pekan", "libur nasional", "sepi", "waktu terbaik", "busy", "crowded",
                   "best time"),
    "menu-andalan-dan-terlaris": ("andalan", "terlaris", "favorit", "rekomendasi", "paling laris", "best seller",
                                  "recommend", "signature", "populer", "popular", "paket", "khas", "cepat habis",
                                  "jempol"),
    "porsi-untuk-rombongan": ("cukup untuk", "cukup buat", "untuk berapa orang", "buat berapa orang",
                              "berapa porsi", "pesan berapa", "besar porsi", "porsinya", "serves", "how many people"),
    "harga-per-ukuran": ("sesuai ukuran", "per ukuran", "ukuran", "harga bakakak", "harga nila", "by size", "size",
                         "ukuran sedang", "ukuran besar"),
}

CATEGORY_KEYWORDS: dict[str, tuple[str, ...]] = {
    "makanan": ("lauk", "daftar menu", "menu apa saja", "ada menu apa", "semua menu", "sayur", "dishes",
                "main course", "vegetarian", "tidak pedas", "full menu"),
    "minuman": ("minuman", "minum", "drinks", "drink", "beverage", "jus", "juice", "kopi", "coffee", "teh"),
    "sambel": ("sambal", "sambel"),
    "cemilan": ("cemilan", "camilan", "snack", "dessert", "penutup", "manis"),
    "aneka-gorengan": ("gorengan", "fried snack"),
}


def _contains(haystack: str, keyword: str) -> bool:
    # Akhiran -nya/-kah/-lah diizinkan ("pesannya", "instagramnya").
    return re.search(rf"(?<![a-z0-9]){re.escape(keyword.strip())}(?:nya|kah|lah)?(?![a-z0-9])", haystack) is not None


@dataclass
class RetrievedChunk:
    chunk: Chunk
    score: float
    via: str  # "vector" | "lexical" | "both"

    @property
    def ref(self) -> str:
        return self.chunk.ref

    @property
    def text(self) -> str:
        return self.chunk.text

    def as_source(self) -> dict:
        meta = self.chunk.metadata
        return {"source": meta["source"], "id": meta.get("item_id") or meta.get("topic")}


class Retriever:
    def __init__(self, settings: Settings, llm, catalog: Optional[MenuCatalog] = None,
                 index: Optional[KnowledgeIndex] = None, auto_build: bool = True):
        self.settings = settings
        self.llm = llm
        self.catalog = catalog or MenuCatalog.load(settings.menu_path, settings.menu_descriptions_path)
        self.pajak_persen: Optional[int] = None
        self.chunks = {c.id: c for c in build_chunks(settings, self.catalog)}
        self.index = index or KnowledgeIndex(settings, llm)
        self._sync_lock = threading.Lock()  # menjaga _sync_pending
        self._build_lock = threading.Lock()  # satu build() pada satu waktu
        self._sync_pending = False
        if auto_build:
            # Selalu disamakan dengan file data saat dibuat. build() idempoten: hanya chunk baru/berubah yang di-embed
            # (biasanya nol, tanpa panggilan API) dan chunk yang sudah dihapus ikut dibuang. Dulu hanya dibangun saat
            # index kosong, jadi perubahan KB tidak pernah sampai ke index yang tersimpan di volume produksi
            # (scripts/build_kb.py tidak ikut di image).
            self.sync_index()

    def sync_index(self) -> None:
        """Samakan index vektor dengan chunk saat ini. Gagal tidak menghentikan asisten: teks chunk selalu dibaca dari
        `self.chunks`, vektor lama tetap dipakai, dan bila index masih kosong pencarian memakai pencocokan leksikal
        saja (sama seperti search() saat embedding gagal). Index kosong terlihat di /ai/assistant/health."""
        try:
            with self._build_lock:
                stats = self.index.build(list(self.chunks.values()))
            if stats["added"] or stats["updated"] or stats["deleted"]:
                logger.info("index KB disinkronkan dengan data: %s", stats)
        except Exception as exc:  # noqa: BLE001 - embedding gagal (salah konfigurasi, kuota, jaringan)
            logger.warning("index KB gagal disinkronkan (%s: %s); pencarian memakai vektor lama atau leksikal",
                           type(exc).__name__, str(exc)[:200])

    def set_catalog(self, catalog: MenuCatalog, pajak_persen: Optional[int] = None, *, background: bool = True) -> None:
        """Pakai menu terkini (dari backend). Teks chunk langsung diganti, jadi jawaban berikutnya sudah memakai harga
        dan nama baru; index vektor disinkronkan di belakang (hanya chunk yang berubah di-embed ulang) agar pertanyaan
        tidak menunggu panggilan embedding. Selama sinkronisasi, vektor lama tetap menunjuk id chunk yang sama."""
        self.catalog = catalog
        self.pajak_persen = pajak_persen
        self.chunks = {c.id: c for c in build_chunks(self.settings, catalog, pajak_persen)}
        if not background:
            self.sync_index()
            return
        with self._sync_lock:
            if self._sync_pending:
                return  # sinkronisasi yang sedang antre akan membaca self.chunks terbaru
            self._sync_pending = True
        threading.Thread(target=self._sync_in_background, name="kb-sync", daemon=True).start()

    def _sync_in_background(self) -> None:
        with self._sync_lock:
            self._sync_pending = False
        self.sync_index()

    # ------------------------------------------------------------------ leksikal
    def lexical(self, query: str) -> dict[str, float]:
        scores: dict[str, float] = {}
        for match in self.catalog.find(query):
            scores[f"menu:{match.item.id}"] = 0.95 if match.exact else 0.85
        low = " ".join(query.lower().split())
        for slug, keywords in TOPIC_KEYWORDS.items():
            if f"info:{slug}" in self.chunks and any(_contains(low, kw) for kw in keywords):
                scores[f"info:{slug}"] = 0.9
        for slug, keywords in CATEGORY_KEYWORDS.items():
            if f"menulist:{slug}" in self.chunks and any(_contains(low, kw) for kw in keywords):
                scores[f"menulist:{slug}"] = 0.88
        return scores

    # ------------------------------------------------------------------ gabungan
    def search(self, query: str, k: Optional[int] = None, min_score: Optional[float] = None) -> list[RetrievedChunk]:
        k = k or self.settings.retrieval_top_k
        threshold = self.settings.effective_min_score if min_score is None else min_score
        if not query.strip():
            return []
        lexical = self.lexical(query)
        vector: dict[str, float] = {}
        try:
            embedding = self.llm.embed([query], task="query")[0]
            vector = {cid: score for cid, score in self.index.query(embedding, max(k * 2, 8)) if cid in self.chunks}
        except Exception as exc:  # noqa: BLE001 - embedding gagal: tetap jalan dengan leksikal saja
            logger.warning("pencarian vektor gagal (%s); memakai pencocokan leksikal saja", type(exc).__name__)

        results: list[RetrievedChunk] = []
        for cid in set(lexical) | set(vector):
            lex, vec = lexical.get(cid), vector.get(cid)
            if lex is None and (vec is None or vec < threshold):
                continue
            score = max(lex or 0.0, vec or 0.0)
            via = "both" if (lex is not None and vec is not None and vec >= threshold) else ("lexical" if lex else "vector")
            results.append(RetrievedChunk(self.chunks[cid], round(score, 4), via))
        results.sort(key=lambda r: (-r.score, r.chunk.id))
        return results[:k]

    def topics(self, slugs: list[str]) -> list[RetrievedChunk]:
        """Chunk topik info tertentu (konteks bawaan per intent bila retrieval kosong, atau topik wajib per label Daffa)."""
        return [RetrievedChunk(self.chunks[f"info:{slug}"], 0.6, "intent") for slug in slugs
                if f"info:{slug}" in self.chunks]

    def probe(self, query: str, k: int = 8) -> list[tuple[str, float]]:
        """Skor vektor mentah tanpa ambang, untuk mengkalibrasi RETRIEVAL_MIN_SCORE."""
        embedding = self.llm.embed([query], task="query")[0]
        return self.index.query(embedding, k)


__all__ = ["Retriever", "RetrievedChunk", "TOPIC_KEYWORDS", "CATEGORY_KEYWORDS", "slugify"]
