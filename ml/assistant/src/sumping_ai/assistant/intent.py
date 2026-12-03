"""Intent: klien untuk endpoint intent Daffa + router aturan sederhana sebagai cadangan.

Intent classifier yang sebenarnya adalah tugas Daffa. Modul ini hanya (1) memanggil endpoint-nya
bila `INTENT_URL` diisi, dan (2) menyediakan aturan kata kunci agar asisten tetap berjalan bila
endpoint belum ada atau gagal.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from typing import Optional

import httpx

from ..kb.menu import MenuCatalog

logger = logging.getLogger("sumping_ai.intent")

INTENTS = ("menu_harga", "status_antrean_meja", "info_outlet", "cara_pesan_bayar", "di_luar_topik")
# Intent semu yang hanya dipakai di respons asisten (bukan label classifier).
PSEUDO_INTENTS = ("sapaan", "klarifikasi")


@dataclass
class IntentResult:
    intent: str
    confidence: float
    source: str = "rules"  # "rules" | "remote"
    ambiguous: bool = False
    greeting: Optional[str] = None  # "halo" | "terima_kasih"
    topical: bool = False  # aturan menemukan kata kunci restoran / nama menu
    wants_availability: bool = False


def _rx(*words: str) -> re.Pattern:
    # Akhiran -nya/-kah/-lah diizinkan: "instagramnya", "parkirnya", "bisakah".
    return re.compile(r"(?<![a-z0-9])(?:" + "|".join(words) + r")(?:nya|kah|lah)?(?![a-z0-9])", re.IGNORECASE)


_AVAILABILITY = _rx(
    r"habis", r"masih ada", r"tersedia", r"ketersediaan", r"ready", r"sold ?out", r"available", r"availability",
    r"still have", r"run out", r"kosong", r"stok", r"in stock", r"ada (?:nggak|gak|ga|tidak|kah)", r"masih (?:ada|ready)",
    r"ada\s*\?*\s*$",
)
_RULES: dict[str, re.Pattern] = {
    "status_antrean_meja": _rx(
        r"meja kosong", r"ada meja", r"ada tempat(?! parkir| sholat| salat| ibadah| bermain| main| wudhu)",
        r"tempat kosong", r"space kosong", r"ada space", r"penuh",
        r"(?:antre|antri)(?:an)? (?:sekarang|saat ini|berapa|panjang|hari ini)", r"berapa (?:antrean|antrian|antre|antri)",
        r"antrean(?:nya)?", r"antrian(?:nya)?", r"berapa lama (?:nunggu|menunggu|tunggu|antre|antri)",
        r"(?:nunggu|menunggu|tunggu|antre|antri)(?:nya)? berapa lama",
        r"waktu tunggu", r"estimasi", r"ramai (?:nggak|gak|ga|tidak|sekarang)", r"lagi ramai", r"sekarang ramai",
        r"sedang ramai", r"real ?time", r"saat ini", r"sekarang",
        r"table(?:s)? (?:available|free|open)", r"free table", r"any table", r"is there a table", r"how long is the (?:wait|queue|line)",
        r"wait(?:ing)? time", r"how busy", r"how many (?:people|groups) (?:are )?(?:waiting|in (?:the )?(?:queue|line))", r"right now", r"currently",
    ),
    "menu_harga": _rx(
        r"harga(?:nya)?", r"berapaan", r"menu(?:nya)?", r"makanan", r"minuman", r"minum", r"lauk", r"sayur",
        r"rekomendasi", r"rekomen", r"andalan", r"terlaris", r"favorit", r"pedas", r"porsi", r"apa itu", r"itu apa",
        r"seperti apa", r"terbuat dari", r"isinya", r"rasanya", r"murah", r"mahal", r"cemilan", r"camilan", r"gorengan",
        r"sambal", r"sambel", r"khas sunda", r"vegetarian", r"halal",
        r"price", r"how much", r"cost", r"recommend(?:ation)?s?", r"spicy", r"dish(?:es)?", r"drinks?", r"food",
        r"what is", r"what's", r"best ?seller", r"signature", r"popular", r"cheapest",
    ),
    "cara_pesan_bayar": _rx(
        r"cara (?:pesan|memesan|order|bayar|membayar)", r"pesan(?:nya)?", r"memesan", r"order", r"scan", r"qr", r"barcode",
        r"bayar(?:nya)?", r"membayar", r"pembayaran", r"qris", r"split bill", r"tagihan", r"bill", r"kasir",
        r"patungan", r"cash", r"tunai", r"debit", r"kartu", r"transfer", r"waiters?", r"pelayan", r"tambah pesanan",
        r"pesanan", r"survei", r"survey", r"pin",
        r"pre-? ?order", r"pajak", r"ppn", r"tax", r"service charge", r"biaya layanan", r"ulasan", r"review",
        r"rating", r"(?:hapus|menghapus|batal(?:kan|in)?|membatalkan) (?:menu|pesanan)", r"salah (?:pencet|pesan)",
        r"panggil(?: pelayan| waiters?)", r"call (?:a )?waiter",
        r"how (?:do|can) i (?:order|pay)", r"pay(?:ment)?", r"check ?out",
    ),
    "info_outlet": _rx(
        r"alamat", r"lokasi", r"di ?mana", r"letak", r"arah", r"jam buka", r"buka jam", r"jam berapa", r"jam operasional",
        r"tutup", r"buka", r"kontak", r"whatsapp", r"wa", r"instagram", r"ig", r"telepon", r"telp", r"parkir",
        r"mushola", r"musala", r"toilet", r"wc", r"baby chair", r"kursi bayi", r"fasilitas", r"wifi", r"booking",
        r"reservasi", r"rombongan", r"saung", r"indoor", r"outdoor", r"lesehan", r"kapasitas", r"berapa meja",
        r"waiting list", r"cara (?:antre|antri|daftar|booking)", r"daftar (?:antre|antri|antrean)", r"dipanggil",
        r"weekend", r"akhir pekan", r"libur nasional", r"dp", r"uang muka", r"toleransi", r"restoran apa",
        r"address", r"location", r"where", r"open(?:ing)?(?: hours)?", r"close[sd]?", r"contact", r"phone",
        r"parking", r"prayer room", r"restroom", r"facilities", r"reservations?", r"reserve", r"book(?: a table)?",
        r"how (?:do|can) i (?:queue|join|get a table)", r"large group",
    ),
}
# Kata yang pasti soal tagihan/ulasan walau kalimatnya juga memuat "harga" atau "menu" ("harganya sudah termasuk
# pajak?", "kasih ulasan menu di mana?"): tanpa bobot tambahan, seri dimenangkan menu_harga.
_BILL_OR_REVIEW = _rx(r"pajak", r"ppn", r"tax", r"service charge", r"biaya layanan", r"ulasan", r"review")
_OFF_TOPIC = _rx(
    r"presiden", r"politik", r"pemilu", r"pilpres", r"partai", r"cuaca", r"weather", r"python", r"javascript",
    r"koding", r"coding", r"kode program", r"program(?:kan)?", r"algoritma", r"pr sekolah", r"tugas (?:sekolah|kuliah)",
    r"esai", r"essay", r"skripsi", r"matematika", r"integral", r"persamaan", r"saham", r"crypto", r"kripto",
    r"bitcoin", r"investasi", r"resep", r"recipe", r"film", r"movie", r"lagu", r"lirik", r"song", r"sepak ?bola",
    r"skor", r"pertandingan", r"berita", r"news", r"terjemahkan", r"translate", r"puisi", r"pantun", r"poem",
    r"cerpen", r"ibu ?kota", r"capital of", r"hotel", r"penginapan", r"dokter", r"obat", r"diagnosa", r"lelucon",
    r"joke", r"zodiak", r"ramalan", r"pinjaman", r"judi", r"slot", r"tiket (?:pesawat|kereta)", r"chatgpt", r"gemini",
    r"siapa (?:penemu|pencipta)", r"sejarah (?:indonesia|dunia)", r"world cup", r"stock market", r"homework",
)
_PROCEDURAL = _rx(r"cara", r"bagaimana", r"gimana", r"how (?:do|can|to)", r"daftar", r"aturan", r"syarat", r"boleh")
# Di luar lingkup walau menyebut nama menu: restoran tidak membagikan resep / cara memasak.
_ALWAYS_OFF_TOPIC = _rx(r"resep", r"recipe", r"cara (?:bikin|buat|membuat|masak|memasak)", r"how to (?:cook|make)")
_GREETING = re.compile(
    r"^\s*(?:halo+|hai+|hi+|hello+|hey+|sampurasun|punten|permisi|assalamu ?'?alaikum(?: wr\.? ?wb\.?)?|"
    r"selamat (?:pagi|siang|sore|malam)|good (?:morning|afternoon|evening))(?:\s+(?:kak|min|admin|asisten|there))?[\s!.,?]*$",
    re.IGNORECASE)
_THANKS = re.compile(
    r"^\s*(?:ok(?:e|ay)?[\s,]*)?(?:terima ?kasih|makasih|thanks?(?: you)?|thank you|hatur nuhun|nuhun|sip|siap)"
    r"(?:\s+(?:ya|kak|min|banyak|so much|a lot))*[\s!.,]*$", re.IGNORECASE)
_PRIORITY = ("status_antrean_meja", "menu_harga", "cara_pesan_bayar", "info_outlet")
_VAGUE_WORDS = frozenset(
    "berapa berapaan gimana bagaimana bisa boleh ada apa apakah yang mana itu ini nya kalau terus lalu dong ya kak min "
    "sih mau tanya nanya tolong info infonya dulu aja saja jadi gitu caranya how what which where when much many is it "
    "that this the can i so and then about tell me more please one".split())


class RuleIntentRouter:
    """Router kata kunci (cadangan). Bukan pengganti classifier Daffa; akurasinya tidak dilaporkan."""

    def __init__(self, catalog: Optional[MenuCatalog] = None):
        self.catalog = catalog

    def classify(self, text: str) -> IntentResult:
        if _GREETING.match(text):
            return IntentResult("sapaan", 1.0, greeting="halo", topical=True)
        if _THANKS.match(text):
            return IntentResult("sapaan", 1.0, greeting="terima_kasih", topical=True)

        scores = {intent: len(pattern.findall(text)) for intent, pattern in _RULES.items()}
        if _BILL_OR_REVIEW.search(text):
            scores["cara_pesan_bayar"] += 1
        menu_hit = bool(self.catalog and self.catalog.find(text))
        availability = bool(_AVAILABILITY.search(text))
        procedural = bool(_PROCEDURAL.search(text))
        if menu_hit:
            scores["menu_harga"] += 2
            if availability:
                scores["status_antrean_meja"] += 3  # "cobek belut masih ada?" butuh status real-time
        elif availability and scores["menu_harga"]:
            # "menu apa yang habis?" -> status. Kata "tersedia/ada" saja tidak cukup:
            # "mushola ada nggak?" tetap info outlet, "tersedia helipad?" tetap tidak dikenal.
            scores["status_antrean_meja"] += 1
        if procedural and (scores["info_outlet"] or scores["cara_pesan_bayar"]):
            # "gimana cara antre?" / "cara memesan makanan?" adalah pertanyaan prosedur,
            # bukan permintaan status saat ini atau pertanyaan harga.
            scores["status_antrean_meja"] = max(0, scores["status_antrean_meja"] - 2)
            for intent in ("cara_pesan_bayar", "info_outlet"):
                if scores[intent]:
                    scores[intent] += 1

        if _ALWAYS_OFF_TOPIC.search(text):
            return IntentResult("di_luar_topik", 0.9)
        total = sum(scores.values())
        if _OFF_TOPIC.search(text) and not menu_hit and total <= 2:
            # Kata restoran yang lemah ("sekarang", "harga") tidak menyelamatkan topik yang jelas di luar.
            return IntentResult("di_luar_topik", 0.9 if total == 0 else 0.8)
        # Ambigu = hanya berisi kata tanya/pengisi ("berapa?", "yang mana?", "how much?"), tanpa topik.
        tokens = re.findall(r"[a-z']+", text.lower())
        vague = bool(tokens) and len(tokens) <= 5 and all(tok in _VAGUE_WORDS for tok in tokens)
        if total == 0 or (vague and not menu_hit):
            return IntentResult("di_luar_topik", 0.3, ambiguous=vague)

        best = max(_PRIORITY, key=lambda intent: (scores[intent], -_PRIORITY.index(intent)))
        confidence = round(0.5 + 0.5 * scores[best] / total, 2)
        return IntentResult(best, confidence, topical=True,
                            wants_availability=availability and best == "status_antrean_meja")


class RemoteIntentClient:
    """`POST {INTENT_URL}` body `{"text": ...}` -> `{"intent": ..., "confidence": ...}` (kontrak usulan Daffa)."""

    def __init__(self, url: str, timeout: float = 2.0, http_client: Optional[httpx.Client] = None):
        self.url = url
        self._client = http_client or httpx.Client(timeout=timeout)

    def classify(self, text: str) -> Optional[tuple[str, float]]:
        try:
            resp = self._client.post(self.url, json={"text": text})
            resp.raise_for_status()
            body = resp.json()
            intent, confidence = body["intent"], float(body.get("confidence", 0.0))
        except Exception as exc:  # noqa: BLE001 - apa pun kegagalannya, pakai aturan
            logger.warning("intent remote gagal (%s); memakai router aturan", type(exc).__name__)
            return None
        if intent not in INTENTS:
            logger.warning("intent remote tidak dikenal; memakai router aturan")
            return None
        return intent, max(0.0, min(1.0, confidence))


class IntentRouter:
    def __init__(self, rules: RuleIntentRouter, remote: Optional[RemoteIntentClient] = None,
                 min_confidence: float = 0.6):
        self.rules = rules
        self.remote = remote
        self.min_confidence = min_confidence

    @property
    def mode(self) -> str:
        return "remote" if self.remote is not None else "rules"

    def classify(self, text: str) -> IntentResult:
        local = self.rules.classify(text)
        if self.remote is None or local.greeting:
            return local
        remote = self.remote.classify(text)
        if remote is None:
            return local
        intent, confidence = remote
        if confidence < self.min_confidence:
            if local.topical:
                return local  # classifier ragu tetapi aturan yakin
            return IntentResult(intent, confidence, source="remote", ambiguous=True)
        return IntentResult(intent, confidence, source="remote", topical=local.topical or intent != "di_luar_topik",
                            wants_availability=local.wants_availability and intent == "status_antrean_meja")
