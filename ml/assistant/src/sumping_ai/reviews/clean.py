"""Pembersihan ulasan: gabung file mentah, normalisasi, buang kosong/duplikat, tandai yang tidak relevan."""

from __future__ import annotations

import hashlib
import re
import unicodedata
from pathlib import Path
from typing import Iterable

import pandas as pd
from rapidfuzz import fuzz

from .anonymize import anonymize_text

RAW_COLUMNS = ["review_id", "cabang", "tanggal_ulasan", "rating", "teks_ulasan", "bahasa", "ada_balasan_pemilik",
               "catatan_pengumpul"]
SCRAPE_COLUMNS = RAW_COLUMNS + ["tanggal_relatif", "metode", "waktu_pengambilan"]
CLEAN_COLUMNS = ["review_id", "cabang", "tanggal_ulasan", "rating", "teks_ulasan", "bahasa", "jumlah_kata",
                 "panjang_karakter", "ada_balasan_pemilik", "metode", "tidak_relevan", "sumber"]
# Kolom yang tidak boleh ada di data ulasan (identitas pengulas). Dibuang saat memuat, dengan peringatan.
FORBIDDEN_COLUMN_RE = re.compile(r"nama|name|foto|photo|avatar|profil|profile|pengulas|reviewer|author|penulis|"
                                 r"url|link|tautan|local.?guide|user", re.IGNORECASE)
NEAR_DUPLICATE_THRESHOLD = 92
NEAR_DUPLICATE_MIN_CHARS = 30

_EMOJI_RE = re.compile("[\U0001F000-\U0001FAFF\U00002600-\U000027BF\U0001F1E6-\U0001F1FF⬀-⯿←-⇿]")
_INVISIBLE_RE = re.compile("[︀-️​-‍⁠﻿]")
_WORD_RE = re.compile(r"[a-zA-Z']+")

_ID_WORDS = frozenset(
    "yang dan di ke dari ini itu tidak enak banget sangat sekali makanan tempat pelayanan harga untuk dengan juga "
    "saya kami sudah bisa ada lama nunggu ramah bersih nyaman mantap recommended tapi karena kalau sama buat lagi "
    "nya rasanya tempatnya makanannya pelayanannya parkir luas kurang bagus cukup agak terlalu mahal murah".split())
_EN_WORDS = frozenset(
    "the and is was were are food place service very good great nice delicious tasty but with for this that have had "
    "we they it of to in a an not too long wait waiting clean friendly staff price worth recommended really so".split())
_SU_WORDS = frozenset(
    "pisan teu aya raos nuhun sae tuang abdi urang mah atuh euy hatur lami mirah awis ngeunah raoseun bageur sareng "
    "kanggo oge nu ieu eta kadieu tempatna tuangeun leres pami upami hoyong".split())
# Kata yang menandakan ulasan memang membahas restoran/pengalaman makan.
_RELEVANT_RE = re.compile(
    r"makan|masak|enak|rasa|menu|lezat|sedap|gurih|pedas|manis|porsi|harga|mahal|murah|pelayan|layan|ramah|staf|"
    r"waiters?|tempat|suasana|nyaman|bersih|kotor|toilet|parkir|mushol|antre|antri|tunggu|nunggu|lama|cepat|penuh|"
    r"ramai|rame|meja|saung|sunda|bakakak|nila|ikan|ayam|sambal|sambel|karedok|belut|nasi|minum|kopi|teh|jus|warung|"
    r"resto|kuliner|recommend|mantap|mantul|puas|kecewa|raos|ngeunah|tuang|food|taste|delicious|tasty|service|"
    r"place|price|wait|clean|restaurant|meal|dish|staff|cozy|ambien|yummy|good|great|nice|bad|worst|best", re.IGNORECASE)


def normalize_text(text: object) -> str:
    """NFKC, buang karakter tak terlihat, rapikan spasi, ciutkan emoji/tanda baca berulang."""
    if text is None or (isinstance(text, float) and pd.isna(text)):
        return ""
    out = unicodedata.normalize("NFKC", str(text))
    out = _INVISIBLE_RE.sub("", out)
    out = re.sub(r"[\r\n\t]+", " ", out)
    out = re.sub(r"(" + _EMOJI_RE.pattern + r")(?:\s*\1)+", r"\1", out)  # emoji sama berulang -> satu
    out = re.sub(r"([!?.,])\1{2,}", r"\1\1", out)  # "!!!!" -> "!!"
    out = re.sub(r"([A-Za-z])\1{3,}", r"\1\1", out)  # "enaaaaak" -> "enaak" (angka tidak disentuh)
    return re.sub(r"\s+", " ", out).strip()


def has_content(text: str) -> bool:
    """True bila ada minimal satu kata (bukan hanya emoji/tanda baca)."""
    return bool(_WORD_RE.search(text))


def looks_relevant(text: str) -> bool:
    """True bila teks menyebut hal terkait restoran/pengalaman makan (heuristik; yang False perlu dicek manual)."""
    return bool(_RELEVANT_RE.search(text))


def detect_language(text: str) -> str:
    """Heuristik kasar: id | en | su | campuran | tidak_diketahui. Dipakai hanya bila kolom `bahasa` kosong."""
    tokens = [t.lower() for t in _WORD_RE.findall(text)]
    if not tokens:
        return "tidak_diketahui"
    hits = {"id": sum(t in _ID_WORDS for t in tokens), "en": sum(t in _EN_WORDS for t in tokens),
            "su": sum(t in _SU_WORDS for t in tokens)}
    total = sum(hits.values())
    if total == 0:
        return "tidak_diketahui" if len(tokens) <= 2 else "id"
    top, second = sorted(hits.items(), key=lambda kv: -kv[1])[:2]
    if second[1] >= 2 and second[1] / total >= 0.3:
        return "campuran"
    return top[0]


def dedup_key(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()


def make_review_id(cabang: str, text: str, tanggal: str = "") -> str:
    return hashlib.sha256(f"{cabang}|{tanggal}|{dedup_key(text)}".encode("utf-8")).hexdigest()


def _to_bool(value: object) -> bool:
    return str(value).strip().lower() in ("1", "true", "ya", "y", "yes", "benar", "ada")


def load_raw_files(paths: Iterable[Path]) -> tuple[pd.DataFrame, list[str]]:
    """Gabungkan file hasil scraping dan isian manual. Kolom identitas pengulas dibuang (dengan peringatan)."""
    frames, warnings = [], []
    for path in paths:
        path = Path(path)
        df = pd.read_csv(path, dtype=str, keep_default_na=False, encoding="utf-8-sig")
        forbidden = [c for c in df.columns if c not in SCRAPE_COLUMNS and FORBIDDEN_COLUMN_RE.search(c)]
        if forbidden:
            warnings.append(f"{path.name}: kolom identitas dibuang {forbidden}")
            df = df.drop(columns=forbidden)
        missing = [c for c in ("rating", "teks_ulasan") if c not in df.columns]
        if missing:
            warnings.append(f"{path.name}: dilewati, kolom wajib hilang {missing}")
            continue
        for column in SCRAPE_COLUMNS:
            if column not in df.columns:
                df[column] = ""
        df["metode"] = df["metode"].replace("", "manual")
        df["_file"] = path.name
        frames.append(df[SCRAPE_COLUMNS + ["_file"]])
    if not frames:
        return pd.DataFrame(columns=SCRAPE_COLUMNS + ["_file"]), warnings
    return pd.concat(frames, ignore_index=True), warnings


def clean_reviews(raw: pd.DataFrame) -> tuple[pd.DataFrame, dict]:
    """Kembalikan (data bersih + anonim, statistik pembersihan)."""
    stats = {"baris_mentah": len(raw), "rating_tidak_valid": 0, "ulasan_kosong": 0, "duplikat_id": 0,
             "duplikat_teks_sama": 0, "duplikat_mirip": 0, "nama_dianonimkan": 0, "kontak_dianonimkan": 0,
             "ditandai_tidak_relevan": 0}
    rows = []
    for record in raw.to_dict("records"):
        try:
            rating = int(float(str(record.get("rating", "")).replace(",", ".")))
        except ValueError:
            rating = 0
        if rating not in (1, 2, 3, 4, 5):
            stats["rating_tidak_valid"] += 1
            continue
        text = normalize_text(record.get("teks_ulasan"))
        if not has_content(text):
            stats["ulasan_kosong"] += 1
            continue
        text, counts = anonymize_text(text)
        stats["nama_dianonimkan"] += counts["nama"]
        stats["kontak_dianonimkan"] += counts["kontak"]
        cabang = str(record.get("cabang", "")).strip() or "tidak_diketahui"
        tanggal = str(record.get("tanggal_ulasan", "")).strip()[:7]
        rows.append({
            "review_id": str(record.get("review_id", "")).strip() or make_review_id(cabang, text, tanggal),
            "cabang": cabang,
            "tanggal_ulasan": tanggal,
            "rating": rating,
            "teks_ulasan": text,
            "bahasa": str(record.get("bahasa", "")).strip().lower() or detect_language(text),
            "jumlah_kata": len(text.split()),
            "panjang_karakter": len(text),
            "ada_balasan_pemilik": _to_bool(record.get("ada_balasan_pemilik", "")),
            "metode": str(record.get("metode", "")).strip() or "manual",
            "tidak_relevan": not looks_relevant(text),
            # Data demo buatan make_demo_reviews.py tidak boleh terbaca sebagai ulasan asli.
            "sumber": "demo_sintetis" if str(record.get("metode", "")).strip() == "sintetis_demo" else "asli",
        })

    kept: list[dict] = []
    seen_ids: set[str] = set()
    seen_keys: set[str] = set()
    long_keys: list[str] = []
    for row in rows:
        key = dedup_key(row["teks_ulasan"])
        if row["review_id"] in seen_ids:
            stats["duplikat_id"] += 1
            continue
        if key in seen_keys:
            stats["duplikat_teks_sama"] += 1
            continue
        if len(key) >= NEAR_DUPLICATE_MIN_CHARS and any(
                abs(len(key) - len(other)) <= 0.2 * len(key) and fuzz.ratio(key, other) >= NEAR_DUPLICATE_THRESHOLD
                for other in long_keys):
            stats["duplikat_mirip"] += 1
            continue
        seen_ids.add(row["review_id"])
        seen_keys.add(key)
        if len(key) >= NEAR_DUPLICATE_MIN_CHARS:
            long_keys.append(key)
        kept.append(row)

    clean = pd.DataFrame(kept, columns=CLEAN_COLUMNS)
    stats["ditandai_tidak_relevan"] = int(clean["tidak_relevan"].sum()) if len(clean) else 0
    stats["duplikat_terbuang"] = stats["duplikat_id"] + stats["duplikat_teks_sama"] + stats["duplikat_mirip"]
    stats["baris_bersih"] = len(clean)
    return clean, stats
