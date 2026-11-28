"""Katalog menu dari menu.csv: sumber kebenaran harga untuk KB, tool, dan guardrail harga.

Menu dengan harga per ukuran/varian (Bakakak, Nila, Lemon Tea) memakai kolom `varian_harga`
berformat `Sedang=120000;Besar=125000`, sama dengan tabel `menu_variants` di backend
(docs/skema-database.md bagian 6). Nama varian dipakai untuk mencocokkan `menu_habis` dari live-status.

Sejak 28 Nov 2026 menu.csv berasal dari tim data dengan format backend: kategori berupa kode
(`aneka_gorengan`) yang diubah menjadi label untuk pelanggan (`Aneka Gorengan`), dan kolom `varian` dipisah `|`.
Kolom tambahan (`kelas_masak`, `tersedia`, `deskripsi`, `catatan`, ...) diabaikan; deskripsi menu tetap dari
menu_descriptions.csv.
"""

from __future__ import annotations

import csv
import re
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

from rapidfuzz import fuzz

# Hanya untuk menu tanpa harga sama sekali (mis. menu.csv baru dari Devario yang belum lengkap).
PRICE_UNKNOWN_TEXT = "harga belum tercantum, silakan tanyakan ke staf"
# Tag internal: rincian menu (bahan, cara masak, rasa) belum dikonfirmasi PIC. Tidak ditampilkan sebagai tag,
# tetapi chunk KB-nya diberi penanda BELUM_DIKONFIRMASI (lihat build_index.menu_item_chunk).
UNCONFIRMED_TAG = "perlu_dicek"
INTERNAL_TAGS = {UNCONFIRMED_TAG}
# Kata pada nama menu yang terlalu umum untuk dijadikan penanda menu saat berdiri sendiri.
GENERIC_TOKENS = {"goreng", "tumis", "panas", "manis", "air", "hitam", "murni", "campur", "asin",
                  "bawang", "kampung", "susu", "tea", "es", "oseng", "aneka"}
_TOKEN_RE = re.compile(r"[a-z0-9]+")


def normalize(text: str) -> str:
    text = text.lower().replace("sambal", "sambel").replace("cincau", "cingcau").replace("stroberi", "strawberry")
    return " ".join(_TOKEN_RE.findall(text))


def format_rupiah(value: int) -> str:
    return "Rp" + f"{value:,}".replace(",", ".")


def category_label(kategori: str) -> str:
    """Kode kategori backend (`aneka_gorengan`) -> label untuk pelanggan (`Aneka Gorengan`)."""
    return " ".join(word.capitalize() for word in (kategori or "").replace("_", " ").split())


def variant_label(varian: str) -> str:
    """`Sedang|Besar` -> `Sedang / Besar`. Teks tanpa `|` dikembalikan apa adanya."""
    return " / ".join(part.strip() for part in (varian or "").split("|") if part.strip())


def parse_variant_prices(raw: str, item_id: str = "") -> tuple[tuple[str, int], ...]:
    """`Sedang=120000;Besar=125000` -> (("Sedang", 120000), ("Besar", 125000))."""
    variants = []
    for part in (raw or "").split(";"):
        if not part.strip():
            continue
        name, sep, price = part.partition("=")
        if not sep or not name.strip() or not price.strip().isdigit():
            raise ValueError(f"varian_harga tidak valid untuk {item_id or 'menu'}: {part!r} (format Nama=harga)")
        variants.append((name.strip(), int(price.strip())))
    return tuple(variants)


@dataclass(frozen=True)
class MenuItem:
    id: str
    nama: str
    kategori: str
    harga: Optional[int]
    satuan: str
    varian: str
    tags: tuple[str, ...]
    andalan: bool
    terlaris: bool
    sering_habis: bool
    deskripsi: str = ""
    variants: tuple[tuple[str, int], ...] = ()  # (nama varian, harga), mis. (("Sedang", 120000), ("Besar", 125000))

    @property
    def prices(self) -> frozenset[int]:
        """Semua harga sah untuk menu ini (harga tunggal dan/atau harga tiap varian)."""
        values = {price for _, price in self.variants}
        if self.harga is not None:
            values.add(self.harga)
        return frozenset(values)

    @property
    def unconfirmed(self) -> bool:
        return UNCONFIRMED_TAG in self.tags

    @property
    def has_size_prices(self) -> bool:
        return len({price for _, price in self.variants}) > 1

    @property
    def price_text(self) -> str:
        unit = f" per {self.satuan}" if self.satuan else ""
        if self.has_size_prices:
            return " / ".join(f"{name} {format_rupiah(price)}" for name, price in self.variants) + unit
        prices = self.prices
        if not prices:
            return PRICE_UNKNOWN_TEXT
        return format_rupiah(self.harga if self.harga is not None else min(prices)) + unit

    @property
    def norm_name(self) -> str:
        return normalize(self.nama)


@dataclass(frozen=True)
class MenuMatch:
    item: MenuItem
    score: float  # 1.0 = nama lengkap, 0.8 = kata kunci khas, 0.7 = kata kunci dengan salah ketik
    exact: bool


class MenuCatalog:
    def __init__(self, items: list[MenuItem]):
        self.items = items
        self.by_id = {item.id: item for item in items}
        self._by_length = sorted(items, key=lambda i: len(i.norm_name), reverse=True)
        freq = Counter(tok for item in items for tok in set(item.norm_name.split()))
        # Kata khas: cukup panjang, tidak umum, dan menunjuk paling banyak 4 menu.
        self._token_items: dict[str, list[MenuItem]] = {}
        for item in items:
            for tok in set(item.norm_name.split()):
                if len(tok) >= 3 and tok not in GENERIC_TOKENS and freq[tok] <= 4:
                    self._token_items.setdefault(tok, []).append(item)

    # ------------------------------------------------------------------ muat
    @classmethod
    def load(cls, menu_path: Path, descriptions_path: Optional[Path] = None) -> "MenuCatalog":
        descriptions: dict[str, str] = {}
        if descriptions_path and Path(descriptions_path).exists():
            with open(descriptions_path, encoding="utf-8-sig", newline="") as fh:
                descriptions = {row["id"].strip(): row["deskripsi"].strip() for row in csv.DictReader(fh)}
        items: list[MenuItem] = []
        with open(menu_path, encoding="utf-8-sig", newline="") as fh:
            for row in csv.DictReader(fh):
                harga_raw = (row.get("harga") or "").strip()
                item_id = row["id"].strip()
                items.append(MenuItem(
                    id=item_id,
                    nama=row["nama"].strip(),
                    kategori=category_label(row["kategori"]),
                    harga=int(float(harga_raw)) if harga_raw else None,
                    satuan=(row.get("satuan") or "").strip(),
                    varian=variant_label(row.get("varian") or ""),
                    tags=tuple(t.strip() for t in (row.get("tag") or "").split(";") if t.strip()),
                    andalan=(row.get("andalan") or "").strip().lower() == "true",
                    terlaris=(row.get("terlaris") or "").strip().lower() == "true",
                    sering_habis=(row.get("sering_habis") or "").strip().lower() == "true",
                    deskripsi=descriptions.get(item_id, ""),
                    variants=parse_variant_prices(row.get("varian_harga") or "", item_id),
                ))
        if not items:
            raise ValueError(f"menu kosong: {menu_path}")
        return cls(items)

    # ------------------------------------------------------------------ harga
    @property
    def prices(self) -> set[int]:
        return {price for item in self.items for price in item.prices}

    @property
    def categories(self) -> list[str]:
        return list(dict.fromkeys(item.kategori for item in self.items))

    def name_of(self, item_id: str) -> Optional[str]:
        item = self.by_id.get(item_id)
        return item.nama if item else None

    def by_name(self, name: str) -> Optional[MenuItem]:
        """Menu dengan nama yang sama persis (setelah normalisasi), mis. nama dari `menu_habis` backend."""
        norm = normalize(name or "")
        return next((item for item in self.items if item.norm_name == norm), None)

    # ------------------------------------------------------------------ pencocokan
    def find_exact(self, text: str) -> list[tuple[MenuItem, int]]:
        """Menu yang disebut dengan nama lengkap, atau dengan kata khas yang hanya dimiliki satu menu.

        Mengembalikan (item, posisi) terurut menurut kemunculan. Nama terpanjang menang, jadi
        "Nasi Tutug Oncom" tidak ikut terhitung sebagai "Nasi".
        """
        norm = f" {normalize(text)} "
        found: list[tuple[MenuItem, int]] = []
        for item in self._by_length:
            needle = f" {item.norm_name} "
            pos = norm.find(needle)
            while pos != -1:
                found.append((item, pos))
                norm = norm[:pos + 1] + "#" * (len(needle) - 2) + norm[pos + len(needle) - 1:]
                pos = norm.find(needle)
        for match in re.finditer(r"[a-z0-9]+", norm):
            owners = self._token_items.get(match.group(0), [])
            if len(owners) == 1 and all(owners[0].id != item.id for item, _ in found):
                found.append((owners[0], match.start()))
        found.sort(key=lambda pair: pair[1])
        return found

    def find(self, text: str, limit: int = 6) -> list[MenuMatch]:
        """Menu yang kemungkinan dimaksud teks bebas (nama lengkap, kata khas, atau salah ketik ringan)."""
        matches: dict[str, MenuMatch] = {}
        for item, _ in self.find_exact(text):
            matches[item.id] = MenuMatch(item, 1.0, True)
        tokens = normalize(text).split()
        for tok in tokens:
            for item in self._token_items.get(tok, []):
                matches.setdefault(item.id, MenuMatch(item, 0.8, False))
        if not matches:  # salah ketik: bandingkan kata panjang dengan kata khas
            for tok in tokens:
                if len(tok) < 5:
                    continue
                for key, owners in self._token_items.items():
                    if len(key) >= 5 and fuzz.ratio(tok, key) >= 84:
                        for item in owners:
                            matches.setdefault(item.id, MenuMatch(item, 0.7, False))
        ordered = sorted(matches.values(), key=lambda m: (-m.score, m.item.id))
        return ordered[:limit]

    def match_name(self, name: str) -> list[MenuItem]:
        """Untuk argumen tool `item_name`: menu yang paling cocok dengan nama yang diberikan."""
        found = self.find(name)
        if not found:
            return []
        best = found[0].score
        return [m.item for m in found if m.score == best]
