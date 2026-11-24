"""Tools asisten: status real-time dari backend (meja, antrean, menu habis, jam buka, booking hari ini).

Kontrak (docs/kontrak-api.md bagian J): `GET {BACKEND_BASE_URL}/api/v1/internal/live-status` dengan header
`X-API-Key: <INTERNAL_API_KEY>`. Backend menjawab dengan amplop `{"status": "success", "data": {...}}`,
nama field bahasa Indonesia, dan waktu ISO 8601 UTC (ditampilkan ke pelanggan dalam WIB).

Hanya angka agregat yang dibaca. Field lain dibuang oleh model Pydantic (`extra="ignore"`), jadi nama
atau nomor HP pengantre tidak pernah sampai ke LLM.
"""

from __future__ import annotations

import json
import logging
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from ..config import Settings
from ..kb.menu import MenuCatalog, MenuItem, normalize

logger = logging.getLogger("sumping_ai.tools")

ERROR_FIXTURE = "__error__"  # nama fixture khusus: mensimulasikan backend mati
WIB = timezone(timedelta(hours=7))  # Asia/Jakarta, tanpa jam musim panas
_HHMM = re.compile(r"^([01]?\d|2[0-3])[:.]([0-5]\d)$")


class LiveStatusUnavailable(Exception):
    """Status real-time tidak bisa diambil (backend mati, timeout, atau format tidak sesuai kontrak)."""


# --------------------------------------------------------------------------- model kontrak live-status
class _Model(BaseModel):
    model_config = ConfigDict(extra="ignore")


class RestoranStatus(_Model):
    buka: Optional[bool] = None
    jam_buka: Optional[str] = None  # "HH:MM" WIB; format lain diabaikan saat ditampilkan
    jam_tutup: Optional[str] = None


class AreaStatus(_Model):
    total: int = Field(ge=0)
    kosong: int = Field(ge=0)


class MejaStatus(_Model):
    total: int = Field(ge=0)
    kosong: int = Field(ge=0)
    per_area: dict[str, AreaStatus] = Field(default_factory=dict)
    kosong_per_kapasitas: dict[str, int] = Field(default_factory=dict)


class RentangMenit(_Model):
    min: int = Field(ge=0)
    max: int = Field(ge=0)


class AntreanStatus(_Model):
    grup_menunggu: int = Field(ge=0)
    orang_menunggu: int = Field(ge=0)
    estimasi_menit: Optional[RentangMenit] = None


class MenuHabis(_Model):
    menu: str = Field(min_length=1, max_length=100)
    varian: Optional[str] = Field(default=None, max_length=50)  # null = semua ukuran habis


class BookingHariIni(_Model):
    bisa_booking: bool
    sisa_kuota: Optional[int] = Field(default=None, ge=0)


class LiveStatus(_Model):
    waktu: datetime
    restoran: Optional[RestoranStatus] = None
    meja: MejaStatus
    antrean: AntreanStatus
    menu_habis: list[MenuHabis] = Field(default_factory=list)
    booking_hari_ini: Optional[BookingHariIni] = None

    @property
    def local_time(self) -> datetime:
        ts = self.waktu if self.waktu.tzinfo else self.waktu.replace(tzinfo=timezone.utc)
        return ts.astimezone(WIB)

    @property
    def time_label(self) -> str:
        return self.local_time.strftime("%H.%M")


def clock_label(value: Optional[str]) -> Optional[str]:
    """'9:00' / '09.00' -> '09:00'; None bila bukan jam yang sah."""
    match = _HHMM.match((value or "").strip())
    return f"{int(match.group(1)):02d}:{match.group(2)}" if match else None


# --------------------------------------------------------------------------- klien
class LiveStatusClient:
    def __init__(self, mode: str, *, base_url: str = "", path: str = "/api/v1/internal/live-status",
                 timeout: float = 3.0, fixtures_dir: Optional[Path] = None, fixture_name: str = "live_status.json",
                 api_key: str = "", http_client: Optional[httpx.Client] = None):
        self.mode = mode
        self.url = base_url.rstrip("/") + path
        self.fixtures_dir = Path(fixtures_dir) if fixtures_dir else None
        self.fixture_name = fixture_name
        self._headers = {"X-API-Key": api_key} if api_key else {}
        self._client = http_client or (httpx.Client(timeout=timeout) if mode == "http" else None)

    @classmethod
    def from_settings(cls, settings: Settings, **kwargs) -> "LiveStatusClient":
        return cls(settings.live_status_mode, base_url=settings.backend_base_url, path=settings.live_status_path,
                   timeout=settings.live_status_timeout_seconds, fixtures_dir=settings.fixtures_dir,
                   fixture_name=settings.live_status_fixture, api_key=settings.backend_api_key, **kwargs)

    def fetch(self) -> LiveStatus:
        try:
            payload = self._fetch_http() if self.mode == "http" else self._fetch_fixture()
            if isinstance(payload, dict) and isinstance(payload.get("data"), dict):
                payload = payload["data"]  # amplop Express {"status": "success", "data": {...}}
            return LiveStatus.model_validate(payload)
        except LiveStatusUnavailable:
            raise
        except (httpx.HTTPError, ValidationError, ValueError, OSError) as exc:
            logger.warning("live-status tidak tersedia: %s", type(exc).__name__)
            raise LiveStatusUnavailable(type(exc).__name__) from exc

    def _fetch_http(self) -> Any:
        resp = self._client.get(self.url, headers=self._headers)
        resp.raise_for_status()
        return resp.json()

    def _fetch_fixture(self) -> Any:
        if self.fixture_name == ERROR_FIXTURE or self.fixtures_dir is None:
            raise LiveStatusUnavailable("fixture error")
        return json.loads((self.fixtures_dir / self.fixture_name).read_text(encoding="utf-8"))

    def reachable(self) -> bool:
        try:
            self.fetch()
            return True
        except LiveStatusUnavailable:
            return False


TOOL_SPECS: list[dict] = [
    {
        "name": "get_live_status",
        "description": ("Ambil status restoran SAAT INI dari backend: buka atau tutup dan jam buka hari ini, jumlah meja "
                        "kosong (total, per area, per kapasitas), jumlah rombongan dan orang di antrean, estimasi waktu "
                        "tunggu rombongan baru, menu yang sedang habis, dan apakah masih bisa booking hari ini."),
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "get_menu_availability",
        "description": "Cek apakah satu menu tertentu (atau ukurannya) sedang tersedia atau habis SAAT INI.",
        "parameters": {
            "type": "object",
            "properties": {"item_name": {"type": "string", "description": "Nama menu, mis. 'Cobek Belut'"}},
            "required": ["item_name"],
        },
    },
]
TOOL_NAMES = tuple(spec["name"] for spec in TOOL_SPECS)


def _clean_name(text: str) -> str:
    return " ".join(str(text).replace("<", "").replace(">", "").split())[:100]


class Toolbox:
    def __init__(self, live_client: LiveStatusClient, catalog: MenuCatalog):
        self.live = live_client
        self.catalog = catalog
        self.specs = TOOL_SPECS

    # ------------------------------------------------------------------ menu habis
    def _resolve(self, name: str) -> Optional[MenuItem]:
        item = self.catalog.by_name(name)
        if item is None:
            matches = self.catalog.match_name(name)
            item = matches[0] if len(matches) == 1 else None
        return item

    def _sold_out(self, status: LiveStatus) -> list[dict]:
        out = []
        for entry in status.menu_habis:
            item = self._resolve(entry.menu)
            out.append({"menu": item.nama if item else _clean_name(entry.menu), "id": item.id if item else None,
                        "varian": _clean_name(entry.varian) if entry.varian else None})
        return out

    def get_live_status(self) -> dict:
        try:
            status = self.live.fetch()
        except LiveStatusUnavailable:
            return {"ok": False, "error": "status_tidak_tersedia"}
        return {
            "ok": True,
            "timestamp": status.waktu.isoformat(),
            "time_label": status.time_label,
            "restoran": status.restoran.model_dump() if status.restoran else None,
            "meja": status.meja.model_dump(),
            "antrean": status.antrean.model_dump(),
            "menu_habis": self._sold_out(status),
            "booking_hari_ini": status.booking_hari_ini.model_dump() if status.booking_hari_ini else None,
        }

    def get_menu_availability(self, item_name: str) -> dict:
        items = self.catalog.match_name(str(item_name or ""))
        if not items:
            return {"ok": True, "found": False, "query": str(item_name or "")[:60]}
        try:
            status = self.live.fetch()
        except LiveStatusUnavailable:
            return {"ok": False, "error": "status_tidak_tersedia"}
        sold = self._sold_out(status)
        result = []
        for item in items:
            entries = [s for s in sold if s["id"] == item.id]
            whole = any(s["varian"] is None for s in entries)
            sizes = list(dict.fromkeys(s["varian"] for s in entries if s["varian"]))
            all_sizes = bool(item.variants) and {normalize(v) for v in sizes} >= {normalize(n) for n, _ in item.variants}
            result.append({"id": item.id, "nama": item.nama, "available": not (whole or all_sizes),
                           "varian_habis": [] if whole else sizes})
        return {"ok": True, "found": True, "timestamp": status.waktu.isoformat(), "time_label": status.time_label,
                "items": result}

    def execute(self, name: str, args: Optional[dict] = None) -> dict:
        args = args or {}
        if name == "get_live_status":
            return self.get_live_status()
        if name == "get_menu_availability":
            return self.get_menu_availability(args.get("item_name", ""))
        return {"ok": False, "error": "tool_tidak_dikenal"}


# --------------------------------------------------------------------------- format teks
def allowed_clock_times(result: dict) -> set[str]:
    """Jam yang boleh muncul di jawaban karena berasal dari data real-time (cap waktu + jam buka/tutup)."""
    times = {result["time_label"]} if result.get("time_label") else set()
    for key in ("jam_buka", "jam_tutup"):
        label = clock_label((result.get("restoran") or {}).get(key))
        if label:
            times.add(label)
    return times


def _range(rng: Optional[dict]) -> Optional[str]:
    if not rng or rng.get("max", 0) <= 0:
        return None
    low, high = sorted((int(rng.get("min", 0)), int(rng["max"])))
    return f"{high}" if low == high else f"{low}–{high}"


def _sold_out_label(entry: dict, lang: str) -> str:
    if not entry.get("varian"):
        return entry["menu"]
    return f"{entry['menu']} ({'size' if lang == 'en' else 'ukuran'} {entry['varian']})"


def format_live_status(result: dict, lang: str = "id") -> str:
    meja, antrean = result["meja"], result["antrean"]
    caps = sorted(meja.get("kosong_per_kapasitas", {}).items(), key=lambda kv: int(kv[0]) if kv[0].isdigit() else 0)
    areas = list(meja.get("per_area", {}).items())
    sold = [_sold_out_label(entry, lang) for entry in result.get("menu_habis", [])]
    est = _range(antrean.get("estimasi_menit")) if antrean["grup_menunggu"] else None
    restoran = result.get("restoran") or {}
    open_at, close_at = clock_label(restoran.get("jam_buka")), clock_label(restoran.get("jam_tutup"))
    booking = result.get("booking_hari_ini")
    en = lang == "en"

    lines = [f"Status as of {result['time_label']} WIB:" if en else f"Status per pukul {result['time_label']} WIB:"]
    if restoran.get("buka") is not None or (open_at and close_at):
        parts = []
        if restoran.get("buka") is not None:
            parts.append(("open now" if restoran["buka"] else "closed now") if en
                         else ("sedang buka" if restoran["buka"] else "sedang tutup"))
        if open_at and close_at:
            parts.append(f"today's hours {open_at}–{close_at} WIB" if en else f"jam buka hari ini {open_at}–{close_at} WIB")
        lines.append(("- Restaurant: " if en else "- Restoran: ") + ", ".join(parts))

    detail = []
    if areas:
        detail.append(", ".join(f"{name} {a['kosong']} {'of' if en else 'dari'} {a['total']}" for name, a in areas))
    if caps:
        detail.append(", ".join((f"{c}-seat: {n}" if en else f"kapasitas {c} orang: {n}") for c, n in caps))
    suffix = f" ({'; '.join(detail)})" if detail else ""
    lines.append((f"- Empty tables: {meja['kosong']} of {meja['total']}" if en
                  else f"- Meja kosong: {meja['kosong']} dari {meja['total']}") + suffix)

    if antrean["grup_menunggu"]:
        lines.append(f"- Queue: {antrean['grup_menunggu']} groups ({antrean['orang_menunggu']} people) waiting" if en
                     else f"- Antrean: {antrean['grup_menunggu']} rombongan ({antrean['orang_menunggu']} orang) sedang menunggu")
    else:
        lines.append("- Queue: no groups waiting" if en else "- Antrean: tidak ada rombongan yang menunggu")
    if est:
        lines.append(f"- Estimated wait for a new group: about {est} minutes" if en
                     else f"- Estimasi waktu tunggu rombongan baru: sekitar {est} menit")
    lines.append(("- Currently sold out: " if en else "- Menu yang sedang habis: ")
                 + (", ".join(sold) if sold else ("none" if en else "tidak ada")))
    if booking:
        if booking.get("bisa_booking"):
            quota = booking.get("sisa_kuota")
            extra = "" if quota is None else (f", {quota} slots left" if en else f", sisa kuota {quota} rombongan")
            lines.append(("- Booking for today: available" if en else "- Booking untuk hari ini: masih tersedia") + extra)
        else:
            lines.append("- Booking for today: not available" if en else "- Booking untuk hari ini: tidak tersedia")
    return "\n".join(lines)


def format_availability(result: dict, lang: str = "id") -> str:
    if not result.get("found"):
        return ("That item is not on our menu list." if lang == "en"
                else "Menu tersebut tidak ditemukan di daftar menu.")
    en = lang == "en"
    parts = []
    for item in result["items"]:
        if not item["available"]:
            state = "SOLD OUT" if en else "HABIS"
        elif item.get("varian_habis"):
            sizes = ", ".join(item["varian_habis"])
            state = f"available, except size {sizes} (sold out)" if en else f"tersedia, kecuali ukuran {sizes} (habis)"
        else:
            state = "available" if en else "tersedia"
        parts.append(f"- {item['nama']}: {state}")
    head = (f"Menu availability as of {result['time_label']} WIB:" if en
            else f"Ketersediaan menu per pukul {result['time_label']} WIB:")
    return "\n".join([head] + parts)


def format_tool_result(name: str, result: dict, lang: str = "id") -> Optional[str]:
    if not result.get("ok"):
        return None
    return format_live_status(result, lang) if name == "get_live_status" else format_availability(result, lang)
