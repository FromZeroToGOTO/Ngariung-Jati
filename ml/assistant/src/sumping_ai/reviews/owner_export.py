"""Impor ulasan dari ekspor pemilik Google Business Profile.

Dipakai bila Google Maps hanya menampilkan "tampilan terbatas" (tanpa login cuma beberapa ulasan yang terlihat).
Pemilik usaha bisa mengekspor semua ulasan profil bisnisnya (mis. lewat Google Takeout, produk "Profil Bisnis
Google", atau Business Profile API) lalu membagikan file JSON-nya ke tim.

Format yang dikenali: objek *Review* seperti di Business Profile API, yaitu `reviewId` atau `name`,
`starRating` (`ONE`..`FIVE` atau angka), `comment`, `createTime`, dan `reviewReply`. Objek itu boleh
dibungkus `{"reviews": [...]}` atau berupa list. Bila format ekspor yang diterima berbeda, sesuaikan
`iter_review_objects()`.

Data pengulas (`reviewer.displayName`, `reviewer.profilePhotoUrl`) tidak pernah dibaca atau disimpan. ID
ulasan disimpan sebagai hash SHA-256, sama seperti hasil scraping.
"""

from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime
from pathlib import Path
from typing import Iterable, Iterator

from .gmaps_parser import OUTPUT_COLUMNS

STAR_RATING = {"ONE": 1, "TWO": 2, "THREE": 3, "FOUR": 4, "FIVE": 5}
METHOD = "ekspor_pemilik"
# Google menambahkan terjemahan otomatis: "(Translated by Google) ... (Original) ..." atau versi Indonesia.
_ORIGINAL_RE = re.compile(r"\((?:Original|Asli)\)\s*(.+)$", re.DOTALL)
_TRANSLATED_RE = re.compile(r"^\s*\((?:Translated by Google|Diterjemahkan oleh Google)\)\s*", re.IGNORECASE)


def original_text(comment: object) -> str:
    """Ambil teks asli pengulas; buang terjemahan otomatis Google bila ada."""
    text = str(comment or "").strip()
    match = _ORIGINAL_RE.search(text)
    if match:
        return match.group(1).strip()
    return _TRANSLATED_RE.sub("", text).strip()


def iter_review_objects(payload: object) -> Iterator[dict]:
    if isinstance(payload, list):
        for item in payload:
            yield from iter_review_objects(item)
    elif isinstance(payload, dict):
        if isinstance(payload.get("reviews"), list):
            yield from iter_review_objects(payload["reviews"])
        elif "starRating" in payload or "comment" in payload:
            yield payload


def _rating(value: object) -> int | None:
    if isinstance(value, str) and value.strip().upper() in STAR_RATING:
        return STAR_RATING[value.strip().upper()]
    try:
        rating = int(float(value))
    except (TypeError, ValueError):
        return None
    return rating if 1 <= rating <= 5 else None


def parse_owner_reviews(payloads: Iterable[object], *, cabang: str, retrieved_at: datetime) -> list[dict]:
    rows, seen = [], set()
    for payload in payloads:
        for review in iter_review_objects(payload):
            rating = _rating(review.get("starRating"))
            if rating is None:
                continue
            created = str(review.get("createTime") or "")
            text = original_text(review.get("comment"))
            raw_id = str(review.get("reviewId") or review.get("name") or f"{created}|{text}")
            review_id = hashlib.sha256(raw_id.encode("utf-8")).hexdigest()
            if review_id in seen:
                continue
            seen.add(review_id)
            reply = review.get("reviewReply") or {}
            rows.append({
                "review_id": review_id, "cabang": cabang,
                "tanggal_ulasan": created[:7] if re.match(r"\d{4}-\d{2}", created) else "",
                "rating": rating, "teks_ulasan": text, "bahasa": "",
                "ada_balasan_pemilik": "true" if str(reply.get("comment") or "").strip() else "false",
                "catatan_pengumpul": "", "tanggal_relatif": "", "metode": METHOD,
                "waktu_pengambilan": retrieved_at.isoformat(timespec="seconds"),
            })
    return [{column: row[column] for column in OUTPUT_COLUMNS} for row in rows]


def load_owner_export(path: Path) -> list[object]:
    """Satu file JSON atau folder (dicari rekursif) berisi file JSON ekspor."""
    path = Path(path)
    files = sorted(path.rglob("*.json")) if path.is_dir() else [path]
    return [json.loads(f.read_text(encoding="utf-8-sig")) for f in files]
