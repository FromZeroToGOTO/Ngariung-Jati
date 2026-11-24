"""Parser HTML panel ulasan Google Maps (tanpa browser, sehingga bisa diuji dengan fixture).

Hanya field berikut yang diekstrak: rating, tanggal relatif, teks ulasan, ada/tidaknya balasan
pemilik, dan hash SHA-256 dari id ulasan. Nama pengulas, foto, tautan profil, jumlah ulasan
pengulas, dan status Local Guide TIDAK dibaca; elemen-elemennya dibuang dari pohon HTML sebelum
teks diambil, jadi tidak bisa ikut tersimpan walau selector teks meleset.
"""

from __future__ import annotations

import hashlib
import re
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Optional

import yaml
from bs4 import BeautifulSoup, Tag

OUTPUT_COLUMNS = ["review_id", "cabang", "tanggal_ulasan", "rating", "teks_ulasan", "bahasa", "ada_balasan_pemilik",
                  "catatan_pengumpul", "tanggal_relatif", "metode", "waktu_pengambilan"]

_UNITS = {
    "detik": 0.0, "second": 0.0, "menit": 0.0, "minute": 0.0, "jam": 0.0, "hour": 0.0,
    "hari": 1 / 30, "day": 1 / 30, "minggu": 7 / 30, "week": 7 / 30, "bulan": 1.0, "month": 1.0,
    "tahun": 12.0, "year": 12.0,
}
_RELATIVE_RE = re.compile(
    r"(?:(?P<num>\d+)\s*|(?P<one>se|a\s+|an\s+))(?P<unit>detik|menit|jam|hari|minggu|bulan|tahun|seconds?|minutes?|"
    r"hours?|days?|weeks?|months?|years?)\s*(?:yang\s+)?(?:lalu|ago)", re.IGNORECASE)
_YESTERDAY_RE = re.compile(r"\b(kemarin|yesterday)\b", re.IGNORECASE)
_RATING_RE = re.compile(r"(\d)(?:[.,]\d)?\s*(?:bintang|stars?)|rating\s+(\d)(?:[.,]\d)?", re.IGNORECASE)


def load_selectors(path: Path) -> dict:
    return yaml.safe_load(Path(path).read_text(encoding="utf-8"))


def hash_review_id(raw_id: str) -> str:
    """ID halaman tidak disimpan mentah: hanya hash SHA-256-nya."""
    return hashlib.sha256(raw_id.encode("utf-8")).hexdigest()


def find_relative_date(text: str) -> Optional[str]:
    match = _RELATIVE_RE.search(text) or _YESTERDAY_RE.search(text)
    return " ".join(match.group(0).split()) if match else None


def relative_to_month(relative: str, reference: date) -> str:
    """'2 bulan lalu' + tanggal pengambilan -> perkiraan 'YYYY-MM'. Kosong bila tidak dikenali."""
    if not relative:
        return ""
    if _YESTERDAY_RE.search(relative):
        months_back = 0.0
    else:
        match = _RELATIVE_RE.search(relative)
        if not match:
            return ""
        number = int(match.group("num")) if match.group("num") else 1
        unit = match.group("unit").lower().rstrip("s")
        months_back = number * _UNITS[unit]
    if months_back < 1:  # detik s.d. minggu: mundur per hari, bisa jatuh di bulan sebelumnya
        target = reference - timedelta(days=int(round(months_back * 30)))
        return f"{target.year:04d}-{target.month:02d}"
    total = reference.year * 12 + (reference.month - 1) - int(round(months_back))
    return f"{total // 12:04d}-{total % 12 + 1:02d}"


def parse_rating(label: str) -> Optional[int]:
    match = _RATING_RE.search(label or "")
    if not match:
        return None
    value = int(match.group(1) or match.group(2))
    return value if 1 <= value <= 5 else None


def _select_first(node: Tag, selectors: list[str]) -> Optional[Tag]:
    for selector in selectors:
        found = node.select_one(selector)
        if found is not None:
            return found
    return None


def _review_nodes(soup: BeautifulSoup, selectors: dict) -> list[Tag]:
    for selector in selectors["review_item"]:
        nodes = soup.select(selector)
        if nodes:
            # Elemen bersarang (tombol di dalam ulasan) juga membawa atribut id: ambil yang terluar saja.
            ids = {id(n) for n in nodes}
            return [n for n in nodes if not any(id(p) in ids for p in n.parents)]
    return []


def parse_reviews_html(html: str, selectors: dict, *, cabang: str, retrieved_at: datetime) -> list[dict]:
    """Ekstrak baris ulasan dari HTML panel ulasan. Urutan mengikuti halaman; duplikat id dibuang."""
    soup = BeautifulSoup(html, "html.parser")
    id_attr = selectors.get("review_id_attr", "data-review-id")
    rows: list[dict] = []
    seen: set[str] = set()
    for node in _review_nodes(soup, selectors):
        raw_id = node.get(id_attr)
        if not raw_id or raw_id in seen:
            continue
        seen.add(raw_id)

        owner = _select_first(node, selectors["owner_reply"])
        has_reply = owner is not None
        if owner is not None:
            owner.decompose()  # teks balasan pemilik bukan teks ulasan
        for selector in selectors.get("identity_elements", []):  # nama, foto, tautan profil: buang
            for element in node.select(selector):
                element.decompose()

        rating = None
        for selector in selectors["rating"]:
            for element in node.select(selector):
                rating = parse_rating(element.get("aria-label", "") or element.get_text(" ", strip=True))
                if rating:
                    break
            if rating:
                break
        if rating is None:
            continue  # bukan kartu ulasan yang utuh

        date_node = _select_first(node, selectors["date"])
        relative = find_relative_date(date_node.get_text(" ", strip=True)) if date_node else None
        if relative is None:  # cadangan: cari pola "N bulan lalu" di teks pendek mana pun
            for text in node.find_all(string=True):
                if len(text) <= 40 and (relative := find_relative_date(str(text))):
                    break

        text_node = _select_first(node, selectors["text"])
        text = " ".join(text_node.get_text(" ", strip=True).split()) if text_node else ""

        rows.append({
            "review_id": hash_review_id(raw_id),
            "cabang": cabang,
            "tanggal_ulasan": relative_to_month(relative or "", retrieved_at.date()),
            "rating": rating,
            "teks_ulasan": text,
            "bahasa": "",
            "ada_balasan_pemilik": has_reply,
            "catatan_pengumpul": "",
            "tanggal_relatif": relative or "",
            "metode": "scraping",
            "waktu_pengambilan": retrieved_at.isoformat(timespec="seconds"),
        })
    return rows


def looks_blocked(url: str, visible_text: str, selectors: dict) -> bool:
    """True bila halaman tampak CAPTCHA/blokir (dari URL atau teks yang terlihat).

    Skrip harus berhenti dan menyimpan hasil sementara; tidak ada upaya melewatinya.
    """
    low_url = (url or "").lower()
    if any(marker.lower() in low_url for marker in selectors.get("block_url_markers", [])):
        return True
    low = (visible_text or "").lower()
    return any(marker.lower() in low for marker in selectors.get("block_text_markers", []))


def looks_limited(visible_text: str, selectors: dict) -> bool:
    """True bila Google Maps menampilkan "tampilan terbatas": tanpa login hanya beberapa ulasan yang terlihat,
    tombol urutan dan guliran tidak memuat ulasan lain. Ini pembatasan akses, jadi skrip berhenti; jangan dilewati
    dengan login otomatis atau penyamaran browser."""
    low = (visible_text or "").lower()
    return any(marker.lower() in low for marker in selectors.get("limited_view_text_markers", []))
