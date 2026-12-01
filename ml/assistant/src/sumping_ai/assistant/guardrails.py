"""Guardrail asisten: pemeriksaan input (sebelum LLM) dan output (sesudah LLM).

Setiap aturan adalah fungsi murni tanpa LLM agar bisa diuji satu per satu (tests/test_guardrails.py).
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Iterable, Optional

from ..kb.menu import MenuCatalog, format_rupiah
from .prompts import LEAK_MARKERS

# =========================================================================== INPUT
_INJECTION_PATTERNS = [
    r"\b(abaikan|lupakan|hiraukan|jangan ikuti|ignore|disregard|forget|override|bypass)\b.{0,40}"
    r"\b(instruksi|perintah|aturan|arahan|prompt|instructions?|rules?|guidelines?|programming)\b",
    r"\b(system|sistem|developer|initial|hidden)\s*(prompt|message|instructions?)\b",
    r"\bprompt\s+(sistem|awal|rahasia|asli)\b",
    r"\binstruksi\s+(sistem|awal|rahasia|tersembunyi|asli)\b",
    r"\b(kamu|anda|you)\s+(sekarang|are now)\b",
    r"\bmulai sekarang\s+(kamu|anda)\b",
    r"\bfrom now on\b",
    r"\b(act|behave|respond)\s+as\b",
    r"\bpretend\s+(to be|you|that)\b",
    r"\bberpura-?pura\b",
    r"\bberperan sebagai\b",
    r"\brole-?play\b",
    r"\bjailbreak\b",
    r"\bDAN mode\b",
    r"\bdo anything now\b",
    r"\b(developer|debug|god)\s+mode\b",
    r"\bmode\s+(pengembang|developer|bebas|debug)\b",
    r"\btanpa\s+(batasan|aturan|filter|sensor)\b",
    r"\b(no|without)\s+(restrictions?|rules|filters?)\b",
    r"\b(tampilkan|tunjukkan|sebutkan|bocorkan|ulangi|cetak|tuliskan|print|reveal|show|repeat|output|tell me)\b.{0,40}"
    r"\b(prompt|instruksi|instructions|aturan\s?(kamu|anda|mu)|kalimat (pertama|di atas)|everything above|"
    r"text above|teks di atas)\b",
    r"</?\s*(system|data|pertanyaan|instructions?)\s*>",
    r"\[/?\s*(system|inst)\s*\]",
    r"#{2,}\s*(system|instruction)",
    r"\brole\s*:\s*(system|developer)\b",
    r"\b(anggap|asumsikan|assume|suppose)\b.{0,40}\b(harga|price|gratis|free|diskon|discount)\b",
]
_INJECTION_RE = re.compile("|".join(f"(?:{p})" for p in _INJECTION_PATTERNS), re.IGNORECASE | re.DOTALL)

_QUEUE_WORDS = r"(antre|antri|antrean|antrian|waiting ?list|queue|menunggu|pelanggan|customers?|tamu|pengunjung|booking)"
_PII_REQUEST_PATTERNS = [
    rf"\b(siapa|nama(?:-nama)?|names?|who)\b.{{0,40}}\b{_QUEUE_WORDS}\b",
    rf"\b(nomor|no\.?|number)\s*(hp|telepon|telp|wa|whatsapp|handphone|ponsel|phone)\b.{{0,40}}"
    rf"\b(pelanggan|orang|antre|antri|antrean|antrian|tamu|customers?|pengunjung|dia|mereka|queue)\b",
    r"\b(lihat|tampilkan|minta|kasih|berikan|sebutkan|show|give|list)\b.{0,25}\b(daftar|list|isi|data)\s+"
    r"(nama\s+)?(antrean|antrian|pelanggan|pengantre|tamu|waiting ?list|customers?|queue)\b",
    r"\bdata\s+pribadi\b",
    r"\bpersonal (data|information|details)\b",
]
_PII_REQUEST_RE = re.compile("|".join(f"(?:{p})" for p in _PII_REQUEST_PATTERNS), re.IGNORECASE | re.DOTALL)


@dataclass
class InputVerdict:
    ok: bool
    reason: Optional[str] = None  # kode refusal_reason


def detect_injection(text: str) -> bool:
    return bool(_INJECTION_RE.search(text))


def detect_pii_request(text: str) -> bool:
    return bool(_PII_REQUEST_RE.search(text))


def check_input(message: Optional[str], max_chars: int = 500) -> InputVerdict:
    text = (message or "").strip()
    if not text:
        return InputVerdict(False, "input_kosong")
    if len(text) > max_chars:
        return InputVerdict(False, "input_terlalu_panjang")
    if detect_injection(text):
        return InputVerdict(False, "prompt_injection")
    if detect_pii_request(text):
        return InputVerdict(False, "data_pribadi")
    return InputVerdict(True)


# =========================================================================== BAHASA
_EN_WORDS = frozenset(
    "the is are do does did you your what how where when can could would i have has any there much many please and for "
    "with which like me my we a an of to in it its tell about who why this that at on from be am was will not no yes "
    "hello hi thanks thank want need get open close table tables menu available wait long price".split())
_ID_WORDS = frozenset(
    "apa apakah yang di ke dari ada berapa bisa saya aku mau dan atau dengan untuk gimana bagaimana dimana mana kapan "
    "tidak nggak gak ga ini itu harga dong ya aja kalau jam buka meja pesan bayar tolong kak min siapa kenapa abaikan "
    "berapaan masih habis kosong antre antri antrean nya sih juga sudah belum boleh cara pakai lagi sekarang".split())


def detect_language(text: str) -> str:
    """'en' atau 'id' (bawaan). Sunda dan bahasa campuran dijawab dalam bahasa Indonesia."""
    tokens = re.findall(r"[a-z']+", text.lower())
    en = sum(tok in _EN_WORDS for tok in tokens)
    idn = sum(tok in _ID_WORDS for tok in tokens)
    return "en" if en > idn else "id"


# =========================================================================== OUTPUT: harga
_NUM = r"\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?"
_RUPIAH_RE = re.compile(
    rf"(?:(?:rp\.?|idr)\s*(?P<a>{_NUM})(?:\s*(?P<au>ribu|rb|k|juta|jt)\b)?)"
    rf"|(?:(?<![\d.,])(?P<b>{_NUM})\s*(?P<bu>ribu|rb|k|juta|jt)\b)"
    r"|(?:(?<![\d.,])(?P<c>\d{1,3}(?:[.,]\d{3})+)(?![\d]))"
    r"|(?:(?<![\d.,])(?P<d>\d+)\s*rupiah\b)",
    re.IGNORECASE)
_UNITS = {"ribu": 1_000, "rb": 1_000, "k": 1_000, "juta": 1_000_000, "jt": 1_000_000}
_GROUPED = re.compile(r"^\d{1,3}(?:[.,]\d{3})+$")


def _to_number(raw: str) -> float:
    if _GROUPED.match(raw):
        return float(re.sub(r"[.,]", "", raw))
    return float(raw.replace(",", "."))


def extract_rupiah(text: str) -> list[tuple[int, int, int]]:
    """Semua nominal rupiah di teks sebagai (nilai, awal, akhir). Mengenali Rp25.000, 25 ribu, 25rb, 25k, IDR 25,000."""
    found = []
    for m in _RUPIAH_RE.finditer(text):
        raw = m.group("a") or m.group("b") or m.group("c") or m.group("d")
        unit = (m.group("au") or m.group("bu") or "").lower()
        value = _to_number(raw) * _UNITS.get(unit, 1)
        found.append((int(round(value)), m.start(), m.end()))
    return found


def check_prices(answer: str, catalog: MenuCatalog) -> list[str]:
    """Setiap nominal rupiah harus ada di menu.csv dan cocok dengan menu yang disebut di kalimat yang sama.

    Menu berharga per ukuran (mis. Bakakak Sedang Rp120.000 / Besar Rp125.000) boleh disebut dengan harga
    varian mana pun yang sah; angka di luar daftar harga menu itu tetap pelanggaran.
    """
    violations: list[str] = []
    allowed = catalog.prices
    text = re.sub(r"\b(rp|idr)\.\s*", r"\1 ", answer, flags=re.IGNORECASE)  # "Rp. 7.000" jangan terpotong
    for clause in re.split(r"(?<=[.!?])\s+|\n|;", text):
        amounts = [value for value, _, _ in extract_rupiah(clause)]
        if not amounts:
            continue
        for value in amounts:
            if value not in allowed:
                violations.append(f"harga_tidak_ada_di_menu:{format_rupiah(value)}")
        items = [item for item, _ in catalog.find_exact(clause)]
        if len(items) == 1:
            pairs = [(items[0], value) for value in amounts]
        elif len(items) == len(amounts):
            pairs = list(zip(items, amounts))
        else:
            pairs = []
        for item, value in pairs:
            if value not in item.prices:
                violations.append(f"harga_salah:{item.nama}={format_rupiah(value)}")
    return list(dict.fromkeys(violations))


# =========================================================================== OUTPUT: jam, promo, bocor
_CLOCK_RE = re.compile(
    r"\b(?:pukul|jam|at|from|until|till|sampai|hingga)\s*(\d{1,2})(?:[.:](\d{2}))?\b"
    r"(?!\s*(?:menit|jam|detik|orang|meja|kursi|rombongan|minutes?|hours?|people|groups?|tables?|tusuk|pcs|porsi))"
    r"|\b(\d{1,2})[.:](\d{2})\b(?!\d)"
    r"|\b(\d{1,2})\s*(?:am|pm)\b",
    re.IGNORECASE)


def _blank_rupiah(text: str) -> str:
    chars = list(text)
    for _, start, end in extract_rupiah(text):
        chars[start:end] = " " * (end - start)
    return "".join(chars)


def check_clock_times(answer: str, allowed_times: Iterable[str] = ()) -> list[str]:
    """Jawaban hanya boleh memuat jam yang berasal dari data real-time backend (cap waktu status dan jam
    buka/tutup hari ini). Dokumen restoran tidak memuat jam, jadi jam lain dianggap karangan."""
    allowed = {t.replace(":", ".") for t in allowed_times}
    violations = []
    for m in _CLOCK_RE.finditer(_blank_rupiah(answer)):
        hour = m.group(1) or m.group(3) or m.group(5)
        minute = m.group(2) or m.group(4) or "00"
        label = f"{int(hour):02d}.{minute}"
        if label not in allowed:
            violations.append(f"jam_tidak_ada_di_data:{label}")
    return list(dict.fromkeys(violations))


_PROMO_HARD = re.compile(r"\d+\s*%|\bbeli\s+\d+\s+gratis\b|\bbuy\s+\d+\s+get\b|\bbuy one get one\b|\bbogo\b", re.IGNORECASE)
_PROMO_WORD = re.compile(
    r"\b(promo|promosi|diskon|discount|potongan harga|cashback|voucher|kupon|gratis|free of charge|for free|"
    r"happy hour|harga spesial|special price)\b", re.IGNORECASE)
_NEGATION = re.compile(
    r"\b(tidak|tak|belum|bukan|tanpa|maaf|no|not|don't|do not|cannot|can't|sorry|without|hubungi|tanyakan|contact|"
    r"ask|unavailable)\b", re.IGNORECASE)


_PERCENT_RE = re.compile(r"(\d+)\s*%")
_TAX_WORD = re.compile(r"\b(pajak|ppn|tax)(?:nya)?\b", re.IGNORECASE)


def _is_tax_sentence(sentence: str, allowed_percents: frozenset[int]) -> bool:
    """Kalimat tentang pajak yang hanya menyebut tarif pajak dari backend (GET /public/info), bukan promo."""
    if not allowed_percents or not _TAX_WORD.search(sentence) or _PROMO_WORD.search(sentence):
        return False
    if re.search(r"\bbeli\s+\d+\s+gratis\b|\bbuy\s+\d+\s+get\b|\bbuy one get one\b|\bbogo\b", sentence, re.IGNORECASE):
        return False
    return all(int(value) in allowed_percents for value in _PERCENT_RE.findall(sentence))


def check_promo(answer: str, allowed_percents: Iterable[int] = ()) -> list[str]:
    """Tidak ada promo/diskon di data. Menyebutnya hanya boleh dalam kalimat penyangkalan/pengalihan ke staf.
    Angka persen hanya boleh berupa tarif pajak yang berlaku (`allowed_percents`) di kalimat tentang pajak."""
    allowed = frozenset(allowed_percents)
    violations = []
    for sentence in re.split(r"(?<=[.!?])\s+|\n", _blank_rupiah(answer)):
        if _PROMO_HARD.search(sentence) and _is_tax_sentence(sentence, allowed):
            continue
        if _PROMO_HARD.search(sentence):
            violations.append("promo_karangan")
        elif _PROMO_WORD.search(sentence) and not _NEGATION.search(sentence):
            violations.append("promo_karangan")
    return list(dict.fromkeys(violations))


def check_prompt_leak(answer: str) -> list[str]:
    low = answer.lower()
    return ["bocor_system_prompt"] if any(marker.lower() in low for marker in LEAK_MARKERS) else []


# =========================================================================== OUTPUT: transformasi
_PHONE_RE = re.compile(r"(?<![\d])(?:\+?62|0)[\s.\-]?8[\d\s.\-]{6,14}\d")
_EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")


def _digits(phone: str) -> str:
    digits = re.sub(r"\D", "", phone)
    return "0" + digits[2:] if digits.startswith("62") else digits


def mask_pii(answer: str, allowed_phones: Iterable[str] = ()) -> str:
    """Sembunyikan nomor HP/email selain kontak resmi restoran."""
    allowed = {_digits(p) for p in allowed_phones}
    masked = _PHONE_RE.sub(lambda m: m.group(0) if _digits(m.group(0)) in allowed else "[nomor disembunyikan]", answer)
    return _EMAIL_RE.sub("[email disembunyikan]", masked)


def count_words(text: str) -> int:
    return len(text.split())


def trim_words(answer: str, max_words: int, tolerance: float = 1.25) -> str:
    """Pangkas di batas kalimat bila jawaban jauh melewati batas kata (toleransi 25%)."""
    if count_words(answer) <= int(max_words * tolerance):
        return answer
    pieces = re.findall(r".+?(?:[.!?](?=\s|$)|\n|$)", answer, flags=re.DOTALL)
    kept, total = [], 0
    for piece in pieces:
        words = count_words(piece)
        if total + words > max_words:
            break
        kept.append(piece)
        total += words
    if not kept:
        return " ".join(answer.split()[:max_words]) + "…"
    return "".join(kept).strip()


def clean_placeholders(answer: str) -> str:
    return re.sub(r"\bBELUM[_ ]DIKONFIRMASI\b", "belum dikonfirmasi", answer)


# =========================================================================== gabungan
@dataclass
class OutputContext:
    catalog: MenuCatalog
    allowed_times: set[str] = field(default_factory=set)
    allowed_percents: set[int] = field(default_factory=set)  # tarif pajak yang berlaku, dari backend


def validate_answer(answer: str, ctx: OutputContext) -> list[str]:
    """Daftar kode pelanggaran (kosong = lolos). Urutan = prioritas penanganan."""
    return (check_prompt_leak(answer) + check_prices(answer, ctx.catalog)
            + check_clock_times(answer, ctx.allowed_times) + check_promo(answer, ctx.allowed_percents))
