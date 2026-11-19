"""Tools asisten: status real-time dari backend (meja, antrean, menu habis).

Hanya angka agregat yang dibaca. Field lain di respons backend dibuang oleh model Pydantic
(`extra="ignore"`), jadi nama atau nomor HP pengantre tidak pernah sampai ke LLM.
"""

from __future__ import annotations

import json
import logging
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from ..config import Settings
from ..kb.menu import MenuCatalog

logger = logging.getLogger("sumping_ai.tools")

ERROR_FIXTURE = "__error__"  # nama fixture khusus: mensimulasikan backend mati


class LiveStatusUnavailable(Exception):
    """Status real-time tidak bisa diambil (backend mati, timeout, atau format tidak sesuai kontrak)."""


class TablesStatus(BaseModel):
    model_config = ConfigDict(extra="ignore")
    total: int = Field(ge=0)
    empty: int = Field(ge=0)
    empty_by_capacity: dict[str, int] = Field(default_factory=dict)


class QueueStatus(BaseModel):
    model_config = ConfigDict(extra="ignore")
    waiting_groups: int = Field(ge=0)
    waiting_people: int = Field(ge=0)
    est_wait_new_group_minutes: Optional[int] = Field(default=None, ge=0)


class LiveStatus(BaseModel):
    model_config = ConfigDict(extra="ignore")
    timestamp: datetime
    tables: TablesStatus
    queue: QueueStatus
    menu_unavailable: list[str] = Field(default_factory=list)

    @property
    def time_label(self) -> str:
        return self.timestamp.strftime("%H.%M")


class LiveStatusClient:
    def __init__(self, mode: str, *, base_url: str = "", path: str = "/api/v1/live-status", timeout: float = 3.0,
                 fixtures_dir: Optional[Path] = None, fixture_name: str = "live_status.json", api_key: str = "",
                 http_client: Optional[httpx.Client] = None):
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
            if isinstance(payload, dict) and "tables" not in payload and isinstance(payload.get("data"), dict):
                payload = payload["data"]  # toleransi amplop {"data": {...}} dari Express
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
        "description": ("Ambil status restoran SAAT INI dari backend: jumlah meja kosong (total dan per kapasitas), "
                        "jumlah rombongan dan orang di antrean, estimasi waktu tunggu rombongan baru, dan daftar menu "
                        "yang sedang habis. Pakai untuk pertanyaan ketersediaan meja, antrean, atau menu apa yang habis."),
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "get_menu_availability",
        "description": "Cek apakah satu menu tertentu sedang tersedia atau habis SAAT INI.",
        "parameters": {
            "type": "object",
            "properties": {"item_name": {"type": "string", "description": "Nama menu, mis. 'Cobek Belut'"}},
            "required": ["item_name"],
        },
    },
]
TOOL_NAMES = tuple(spec["name"] for spec in TOOL_SPECS)


class Toolbox:
    def __init__(self, live_client: LiveStatusClient, catalog: MenuCatalog):
        self.live = live_client
        self.catalog = catalog
        self.specs = TOOL_SPECS

    def get_live_status(self) -> dict:
        try:
            status = self.live.fetch()
        except LiveStatusUnavailable:
            return {"ok": False, "error": "status_tidak_tersedia"}
        return {
            "ok": True,
            "timestamp": status.timestamp.isoformat(),
            "time_label": status.time_label,
            "tables": status.tables.model_dump(),
            "queue": status.queue.model_dump(),
            "menu_unavailable": [{"id": i, "nama": self.catalog.name_of(i)} for i in status.menu_unavailable
                                 if self.catalog.name_of(i)],
        }

    def get_menu_availability(self, item_name: str) -> dict:
        items = self.catalog.match_name(str(item_name or ""))
        if not items:
            return {"ok": True, "found": False, "query": str(item_name or "")[:60]}
        try:
            status = self.live.fetch()
        except LiveStatusUnavailable:
            return {"ok": False, "error": "status_tidak_tersedia"}
        unavailable = set(status.menu_unavailable)
        return {
            "ok": True,
            "found": True,
            "timestamp": status.timestamp.isoformat(),
            "time_label": status.time_label,
            "items": [{"id": i.id, "nama": i.nama, "available": i.id not in unavailable} for i in items],
        }

    def execute(self, name: str, args: Optional[dict] = None) -> dict:
        args = args or {}
        if name == "get_live_status":
            return self.get_live_status()
        if name == "get_menu_availability":
            return self.get_menu_availability(args.get("item_name", ""))
        return {"ok": False, "error": "tool_tidak_dikenal"}


# --------------------------------------------------------------------------- format teks
def format_live_status(result: dict, lang: str = "id") -> str:
    tables, queue = result["tables"], result["queue"]
    caps = sorted(tables.get("empty_by_capacity", {}).items(), key=lambda kv: int(kv[0]) if kv[0].isdigit() else 0)
    unavailable = [m["nama"] for m in result.get("menu_unavailable", [])]
    est = queue.get("est_wait_new_group_minutes")
    if lang == "en":
        cap_text = ", ".join(f"{n} for {c} people" for c, n in caps)
        lines = [f"Status as of {result['time_label']} WIB:",
                 f"- Empty tables: {tables['empty']} of {tables['total']}" + (f" ({cap_text})" if cap_text else ""),
                 f"- Queue: {queue['waiting_groups']} groups ({queue['waiting_people']} people) waiting"]
        if est is not None:
            lines.append(f"- Estimated wait for a new group: about {est} minutes")
        lines.append("- Currently sold out: " + (", ".join(unavailable) if unavailable else "none"))
        return "\n".join(lines)
    cap_text = ", ".join(f"kapasitas {c} orang: {n}" for c, n in caps)
    lines = [f"Status per pukul {result['time_label']} WIB:",
             f"- Meja kosong: {tables['empty']} dari {tables['total']}" + (f" ({cap_text})" if cap_text else ""),
             f"- Antrean: {queue['waiting_groups']} rombongan ({queue['waiting_people']} orang) sedang menunggu"]
    if est is not None:
        lines.append(f"- Estimasi waktu tunggu rombongan baru: sekitar {est} menit")
    lines.append("- Menu yang sedang habis: " + (", ".join(unavailable) if unavailable else "tidak ada"))
    return "\n".join(lines)


def format_availability(result: dict, lang: str = "id") -> str:
    if not result.get("found"):
        return ("That item is not on our menu list." if lang == "en"
                else "Menu tersebut tidak ditemukan di daftar menu.")
    parts = []
    for item in result["items"]:
        if lang == "en":
            parts.append(f"- {item['nama']}: {'available' if item['available'] else 'SOLD OUT'}")
        else:
            parts.append(f"- {item['nama']}: {'tersedia' if item['available'] else 'HABIS'}")
    head = (f"Menu availability as of {result['time_label']} WIB:" if lang == "en"
            else f"Ketersediaan menu per pukul {result['time_label']} WIB:")
    return "\n".join([head] + parts)


def format_tool_result(name: str, result: dict, lang: str = "id") -> Optional[str]:
    if not result.get("ok"):
        return None
    return format_live_status(result, lang) if name == "get_live_status" else format_availability(result, lang)
