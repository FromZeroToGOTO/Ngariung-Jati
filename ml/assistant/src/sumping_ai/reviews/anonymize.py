"""Anonimisasi teks ulasan: nama orang -> [NAMA]; nomor HP, email, akun media sosial, tautan -> [KONTAK].

Nama dan foto PENGULAS tidak pernah dikumpulkan sama sekali (lihat scraper dan template). Modul ini
menangani identitas yang terselip DI DALAM teks ulasan, misalnya "dilayani Pak Asep" atau "WA 0812...".
"""

from __future__ import annotations

import re

NAME_TOKEN = "[NAMA]"
CONTACT_TOKEN = "[KONTAK]"

# Sapaan yang lazim diikuti nama orang.
_TITLES = (r"pak|bapak|bpk|bu|ibu|kang|akang|teh|teteh|mas|mbak|mba|kak|kakak|bang|abang|aa|ceu|mang|bi|bibi|neng|"
           r"ujang|haji|hj|mr|mrs|ms|miss|sdr|sdri|saudara|saudari|om|tante|chef|koki")
# Kata yang sering mengikuti sapaan tetapi bukan nama.
_NOT_NAMES = frozenset(
    "yang dan di ke dari ini itu saya kami kita nya tolong mohon maaf terima kasih sudah belum tidak bisa mau ada "
    "pelayan pelayannya kasir kasirnya manager manajer satpam parkir waiters waiter waitress owner pemilik staf staff "
    "karyawan pegawai koki juga sangat banget sekali ramah baik cepat lama enak manis hangat panas dingin tawar "
    "tarik hijau botol celup poci pucuk susu melati jeruk lemon pelayanannya makanannya tempatnya saja aja lagi "
    "dong deh sih ya yg dgn utk and the is was very".split())
# Nama depan yang umum dan tidak bermakna ganda sebagai kata biasa.
_COMMON_NAMES = (
    "asep|ujang|dedi|deden|dadang|cecep|agus|budi|bambang|joko|eko|hendra|rudi|andi|rizky|rizki|fajar|iwan|yanto|"
    "wawan|dani|doni|feri|ferry|gilang|irfan|yusuf|ahmad|muhammad|rahmat|ridwan|taufik|hidayat|panji|roy|daffa|"
    "farrel|juanda|rayhan|devario|siti|sri|dewi|rina|rini|yuli|yuni|ani|ana|ayu|nur|nurul|fitri|lina|lilis|neneng|"
    "euis|cucu|ai|imas|entin|tati|wati|yanti|susi|sari|ratna|maya|nia|tina|tini|eva|ika|desi|devi|anisa|annisa|"
    "aisyah|putri|indah|wulan|mega|novi|vina|mira|dina|dini|elis|nani|tuti|ida|heni|eni")
_AMBIGUOUS_NAMES = frozenset({"ai", "ani", "ana", "ayu", "nur", "sari", "putri", "indah", "wulan", "mega", "ida", "sri",
                              "cucu", "dini", "maya", "fajar", "fitri", "rahmat", "gilang", "roy", "eva", "ika"})

_PHONE_RE = re.compile(r"(?<![\w])(?:\+?62|0)[\s.\-]?8(?:[\s.\-]?\d){7,12}(?![\d])")
_EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_URL_RE = re.compile(r"(?:https?://|www\.)\S+|\b(?:wa\.me|bit\.ly|instagram\.com|tiktok\.com|facebook\.com|fb\.com)/\S+",
                     re.IGNORECASE)
# Handle wajib mengandung huruf: "@2.500" (harga per buah) bukan akun.
_HANDLE_RE = re.compile(r"(?<![\w@])@(?=[0-9_.]*[A-Za-z])[A-Za-z0-9_.]{3,30}")
_SOCIAL_RE = re.compile(r"\b(ig|instagram|insta|tiktok|tik tok|fb|facebook|twitter|telegram|line)\b\s*[:=]?\s*"
                        r"(?!\[KONTAK\])([A-Za-z0-9_.]{3,30})\b", re.IGNORECASE)
_SOCIAL_STOP = frozenset("nya saya kami kita dan yang di ke dari atau juga untuk dengan ya dong aja resto restoran "
                         "warung official resmi mereka kalian anda kamu aku gue ini itu sudah belum bisa ada tidak".split())
_TITLE_NAME_RE = re.compile(rf"\b({_TITLES})\.?\s+([A-Za-z][A-Za-z'’]{{1,20}})\b", re.IGNORECASE)
_COMMON_NAME_RE = re.compile(rf"\b({_COMMON_NAMES})\b", re.IGNORECASE)
_PLACEHOLDER_RE = re.compile(r"\[(?:NAMA|KONTAK)\]")


def _mask_title_name(match: re.Match) -> str:
    title, word = match.group(1), match.group(2)
    if word.lower() in _NOT_NAMES or word.upper() in ("NAMA", "KONTAK"):
        return match.group(0)
    # Sapaan + kata berhuruf besar, atau sapaan + nama umum: anggap nama orang.
    if word[0].isupper() or _COMMON_NAME_RE.fullmatch(word):
        return f"{title} {NAME_TOKEN}"
    return match.group(0)


def _mask_common_name(match: re.Match) -> str:
    word = match.group(0)
    if word.lower() in _AMBIGUOUS_NAMES and not word[0].isupper():
        return word  # "indah", "sari", "ayu" huruf kecil hampir selalu kata biasa
    return NAME_TOKEN


def _mask_social(match: re.Match) -> str:
    platform, handle = match.group(1), match.group(2)
    if handle.lower() in _SOCIAL_STOP or handle.lower().startswith("warungpengkolanjati"):
        return match.group(0)
    return f"{platform} {CONTACT_TOKEN}"


def anonymize_text(text: str) -> tuple[str, dict]:
    """Kembalikan (teks anonim, jumlah penggantian per jenis). Idempoten."""
    counts = {"kontak": 0, "nama": 0}

    def sub(pattern: re.Pattern, repl, value: str, key: str) -> str:
        out, n = pattern.subn(repl, value)
        if callable(repl):  # hitung hanya yang benar-benar berubah
            n = len(_PLACEHOLDER_RE.findall(out)) - len(_PLACEHOLDER_RE.findall(value))
        counts[key] += max(n, 0)
        return out

    out = text or ""
    out = sub(_URL_RE, CONTACT_TOKEN, out, "kontak")
    out = sub(_EMAIL_RE, CONTACT_TOKEN, out, "kontak")
    out = sub(_PHONE_RE, CONTACT_TOKEN, out, "kontak")
    out = sub(_HANDLE_RE, CONTACT_TOKEN, out, "kontak")
    out = sub(_SOCIAL_RE, _mask_social, out, "kontak")
    out = sub(_TITLE_NAME_RE, _mask_title_name, out, "nama")
    out = sub(_COMMON_NAME_RE, _mask_common_name, out, "nama")
    return out, counts


def find_identity_patterns(text: str) -> list[str]:
    """Pola identitas yang masih tersisa (dipakai validasi; pada data bersih hasilnya harus kosong)."""
    anonymized, counts = anonymize_text(text or "")
    if anonymized == (text or ""):
        return []
    return [kind for kind, n in counts.items() if n]
