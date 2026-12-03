"""Menu terkini dari backend: harga, nama, dan menu aktif mengikuti database, bukan menu.csv statis.

Sumber data adalah endpoint publik yang sudah dipakai menu digital, jadi kontrak API tidak berubah:

- `GET /api/v1/public/menu`: hanya menu dan varian `aktif`, lengkap dengan harga per varian (docs/kontrak-api.md).
- `GET /api/v1/public/info`: `pajak_persen` (tarif pajak dari pengaturan manager).

Hasilnya disimpan `menu_cache_seconds` (bawaan 30 detik), jadi perubahan di halaman Kelola menu terbaca asisten
dalam waktu itu tanpa satu panggilan backend per pertanyaan. Bila backend gagal, dipakai salinan terakhir yang
berhasil; bila belum pernah berhasil, menu.csv. Asisten tidak pernah gagal karena menu.

menu.csv tetap berguna sebagai data kurasi: id stabil (`M03`, dipakai evaluasi dan sumber jawaban), deskripsi dari
menu_descriptions.csv, tag `perlu_dicek`, dan tanda `sering_habis`. Data itu ditempelkan ke menu backend yang
namanya sama. Menu yang namanya tidak dikenal (misalnya diganti manager sebelum layanan dinyalakan) memakai data
backend dan diberi tanda belum dikonfirmasi.
"""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass
from typing import Any, Callable, Optional

import httpx

from ..config import Settings
from .menu import UNCONFIRMED_TAG, MenuCatalog, MenuItem, category_label

logger = logging.getLogger("sumping_ai.menu")

SOURCE_BACKEND = "backend"
SOURCE_LAST_GOOD = "salinan_terakhir"
SOURCE_CSV = "menu_csv"
SINGLE_VARIANT = "reguler"


@dataclass(frozen=True)
class MenuSnapshot:
    catalog: MenuCatalog
    pajak_persen: Optional[int]  # None = tidak diketahui (mode csv atau info backend gagal)
    source: str  # SOURCE_BACKEND | SOURCE_LAST_GOOD | SOURCE_CSV


def _unwrap(payload: Any) -> Any:
    """Amplop Express `{"status": "success", "data": {...}}` -> isi `data`."""
    if isinstance(payload, dict) and isinstance(payload.get("data"), dict):
        return payload["data"]
    return payload


def _strip_per(satuan: Optional[str]) -> str:
    """Satuan backend `per 10 tusuk` -> `10 tusuk` (price_text menambahkan kata `per` sendiri)."""
    text = " ".join(str(satuan or "").split())
    return text[4:] if text.lower().startswith("per ") else text


def catalog_from_backend(payload: Any, fallback: MenuCatalog, remembered: Optional[dict[int, str]] = None) -> MenuCatalog:
    """Jawaban `GET /public/menu` -> MenuCatalog. `remembered` (id backend -> id menu.csv) menjaga id dan data kurasi
    tetap menempel saat manager mengganti nama menu selama layanan berjalan; diisi saat nama masih cocok."""
    remembered = remembered if remembered is not None else {}
    groups = _unwrap(payload).get("kategori")
    if not isinstance(groups, list):
        raise ValueError("jawaban menu tanpa daftar kategori")
    items: list[MenuItem] = []
    seen: set[str] = set()
    for group in groups:
        for raw in group.get("items") or []:
            db_id = int(raw["id"])
            nama = " ".join(str(raw["nama"]).split())
            curated = fallback.by_name(nama)
            if curated is not None:
                remembered[db_id] = curated.id
            elif db_id in remembered:
                curated = fallback.by_id.get(remembered[db_id])
            item_id = curated.id if curated is not None and curated.id not in seen else f"DB{db_id}"
            seen.add(item_id)

            variants = [(" ".join(str(v["nama"]).split()), int(v["harga"])) for v in raw.get("varian") or []]
            if not variants:
                continue  # menu tanpa varian aktif tidak bisa dipesan dan tidak punya harga
            single = len(variants) == 1 and variants[0][0].lower() == SINGLE_VARIANT
            kategori = category_label(raw.get("kategori") or group.get("kategori") or "")
            items.append(MenuItem(
                id=item_id,
                nama=nama,
                kategori=kategori,
                harga=variants[0][1] if single else None,
                satuan=curated.satuan if curated is not None else _strip_per(raw.get("satuan")),
                varian="" if single else " / ".join(name for name, _ in variants),
                tags=curated.tags if curated is not None else tuple(raw.get("tag") or ()) + (UNCONFIRMED_TAG,),
                andalan=bool(raw.get("andalan")),
                terlaris=bool(raw.get("terlaris")),
                sering_habis=curated.sering_habis if curated is not None else False,
                deskripsi=curated.deskripsi if curated is not None else " ".join(str(raw.get("deskripsi") or "").split()),
                variants=() if single else tuple(variants),
            ))
    if not items:
        raise ValueError("menu dari backend kosong")
    return MenuCatalog(items)


class MenuSource:
    """Penyedia menu dengan cache. `current()` aman dipanggil dari banyak thread (FastAPI threadpool)."""

    def __init__(self, mode: str, fallback: MenuCatalog, *, base_url: str = "",
                 menu_path: str = "/api/v1/public/menu", info_path: str = "/api/v1/public/info",
                 ttl_seconds: float = 30.0, timeout: float = 3.0, http_client: Optional[httpx.Client] = None,
                 clock: Callable[[], float] = time.monotonic):
        self.mode = mode
        self.fallback = fallback
        self.menu_url = base_url.rstrip("/") + menu_path
        self.info_url = base_url.rstrip("/") + info_path
        self.ttl = ttl_seconds
        self._clock = clock
        self._client = http_client or (httpx.Client(timeout=timeout) if mode == "http" else None)
        self._lock = threading.Lock()
        self._remembered: dict[int, str] = {}
        self._last_attempt: Optional[float] = None
        self._last_good: Optional[MenuSnapshot] = None
        self._snapshot = MenuSnapshot(fallback, None, SOURCE_CSV)

    @classmethod
    def from_settings(cls, settings: Settings, fallback: MenuCatalog, **kwargs) -> "MenuSource":
        return cls(settings.menu_source_mode, fallback, base_url=settings.backend_base_url,
                   menu_path=settings.public_menu_path, info_path=settings.public_info_path,
                   ttl_seconds=settings.menu_cache_seconds, timeout=settings.live_status_timeout_seconds, **kwargs)

    def current(self) -> MenuSnapshot:
        if self.mode != "http":
            return self._snapshot
        with self._lock:
            now = self._clock()
            if self._last_attempt is None or now - self._last_attempt >= self.ttl:
                # Dicatat sebelum mencoba: backend yang mati tidak dicoba ulang di setiap pertanyaan.
                self._last_attempt = now
                self._refresh()
            return self._snapshot

    def _refresh(self) -> None:
        try:
            resp = self._client.get(self.menu_url)
            resp.raise_for_status()
            catalog = catalog_from_backend(resp.json(), self.fallback, self._remembered)
        except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError) as exc:
            if self._last_good is not None:
                self._snapshot = MenuSnapshot(self._last_good.catalog, self._last_good.pajak_persen, SOURCE_LAST_GOOD)
            logger.warning("menu backend tidak tersedia (%s); memakai %s", type(exc).__name__, self._snapshot.source)
            return
        previous = self._snapshot.catalog
        if catalog.items == previous.items:
            catalog = previous  # objek yang sama = tidak ada perubahan, tidak perlu menyusun ulang KB
        else:
            logger.info("menu dari backend berubah: %d menu", len(catalog.items))
        self._snapshot = MenuSnapshot(catalog, self._fetch_tax(), SOURCE_BACKEND)
        self._last_good = self._snapshot

    def _fetch_tax(self) -> Optional[int]:
        try:
            resp = self._client.get(self.info_url)
            resp.raise_for_status()
            value = _unwrap(resp.json()).get("pajak_persen")
        except (httpx.HTTPError, ValueError, AttributeError) as exc:
            logger.warning("info backend tidak tersedia (%s); tarif pajak tidak disebut", type(exc).__name__)
            return self._last_good.pajak_persen if self._last_good else None
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= 100:
            return None
        return int(value) if float(value).is_integer() else None


__all__ = ["MenuSnapshot", "MenuSource", "catalog_from_backend"]
