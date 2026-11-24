"""Pemeriksaan integrasi dua arah sesuai docs/kontrak-api.md (dipakai scripts/check_integration.py).

- Layanan AI -> backend: `GET {BACKEND_BASE_URL}/api/v1/internal/live-status` dengan `INTERNAL_API_KEY`.
- Backend -> layanan AI: `POST /ai/assistant/chat`, `POST /ai/survey/summary`, `GET /health` dengan
  `AI_SERVICE_API_KEY`, termasuk penolakan tanpa kunci dan validasi input.
Pesan kegagalan dibuat spesifik agar mudah ditindaklanjuti oleh pemilik bagian masing-masing.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

import httpx
from pydantic import ValidationError

from .assistant.tools import LiveStatus, format_live_status

ALLOWED_LINK_PREFIXES = ("/menu", "/antrean/daftar", "/booking", "https://wa.me/")


@dataclass
class Check:
    name: str
    ok: bool
    detail: str


def check_live_status(base_url: str, path: str, api_key: str, client: Optional[httpx.Client] = None,
                      timeout: float = 5.0) -> list[Check]:
    url = base_url.rstrip("/") + path
    client = client or httpx.Client(timeout=timeout)
    checks: list[Check] = []
    if not api_key:
        checks.append(Check("INTERNAL_API_KEY terisi", False, "kosong di .env; samakan dengan INTERNAL_API_KEY di api/.env"))
    try:
        resp = client.get(url, headers={"X-API-Key": api_key} if api_key else {})
    except httpx.HTTPError as exc:
        return checks + [Check("backend terjangkau", False, f"{type(exc).__name__}: backend tidak bisa dihubungi di {base_url}")]
    if resp.status_code == 404:
        return checks + [Check("endpoint live-status ada", False, f"404 di {path}: endpoint belum dibuat di backend")]
    if resp.status_code == 401:
        return checks + [Check("INTERNAL_API_KEY diterima", False, "401: kunci berbeda dengan INTERNAL_API_KEY backend")]
    if resp.status_code != 200:
        return checks + [Check("status 200", False, f"backend menjawab {resp.status_code}")]
    try:
        payload = resp.json()
    except ValueError:
        return checks + [Check("jawaban JSON", False, "jawaban bukan JSON")]
    envelope = isinstance(payload, dict) and payload.get("status") == "success" and isinstance(payload.get("data"), dict)
    checks.append(Check("amplop {status: success, data}", envelope, "sesuai kontrak" if envelope else "tanpa amplop"))
    data = payload.get("data") if envelope else payload
    try:
        status = LiveStatus.model_validate(data)
    except ValidationError as exc:
        fields = ", ".join(".".join(str(p) for p in err["loc"]) for err in exc.errors()[:5])
        return checks + [Check("bentuk data sesuai kontrak bagian J", False, f"field bermasalah: {fields}")]
    checks.append(Check("bentuk data sesuai kontrak bagian J", True,
                        f"meja {status.meja.kosong}/{status.meja.total} kosong, {status.antrean.grup_menunggu} rombongan antre"))
    optional = [name for name in ("restoran", "booking_hari_ini") if getattr(status, name) is None]
    checks.append(Check("field opsional lengkap", not optional,
                        "lengkap" if not optional else f"tidak ada: {', '.join(optional)} (asisten tetap jalan)"))
    return checks


def preview_live_status(data: dict) -> str:
    status = LiveStatus.model_validate(data.get("data", data))
    result = {"time_label": status.time_label, "restoran": status.restoran.model_dump() if status.restoran else None,
              "meja": status.meja.model_dump(), "antrean": status.antrean.model_dump(),
              "menu_habis": [{"menu": m.menu, "varian": m.varian} for m in status.menu_habis],
              "booking_hari_ini": status.booking_hari_ini.model_dump() if status.booking_hari_ini else None}
    return format_live_status(result)


def smoke_ai_service(client: httpx.Client, api_key: str) -> list[Check]:
    """`client` harus ber-base_url layanan AI (mis. http://localhost:8001)."""
    checks: list[Check] = []
    key = {"X-API-Key": api_key}

    def call(name: str, method: str, path: str, **kwargs) -> Optional[httpx.Response]:
        try:
            return client.request(method, path, **kwargs)
        except httpx.HTTPError as exc:
            checks.append(Check(name, False, f"{type(exc).__name__}: layanan AI tidak bisa dihubungi"))
            return None

    health = call("GET /health", "GET", "/health")
    if health is not None:
        body = _json(health) if health.status_code == 200 else {}
        ok = health.status_code == 200 and "status" in body and isinstance(body.get("model"), dict)
        detail = f"model.assistant = {body.get('model', {}).get('assistant', 'tidak ada')}" if ok else f"status {health.status_code}"
        checks.append(Check("GET /health (bentuk kontrak)", ok, detail))

    no_key = call("tanpa X-API-Key ditolak", "POST", "/ai/assistant/chat", json={"pesan": "halo"})
    if no_key is not None:
        checks.append(Check("tanpa X-API-Key ditolak", no_key.status_code == 401, f"status {no_key.status_code}"))

    chat = call("POST /ai/assistant/chat", "POST", "/ai/assistant/chat", headers=key,
                json={"pesan": "Berapa harga karedok?", "riwayat": [], "waktu": "2026-11-24T05:00:00.000Z"})
    if chat is not None:
        body = _json(chat) if chat.status_code == 200 else {}
        fields_ok = set(body) == {"jawaban", "tindakan", "model_versi"}
        links_ok = all(str(t.get("link", "")).startswith(ALLOWED_LINK_PREFIXES) for t in body.get("tindakan", []))
        ok = chat.status_code == 200 and fields_ok and links_ok
        detail = (f"model_versi = {body.get('model_versi')}" if ok
                  else f"status {chat.status_code}" + ("" if fields_ok else f", field: {sorted(body)}"))
        checks.append(Check("POST /ai/assistant/chat", ok, detail))

    bad = call("input tidak valid -> 422", "POST", "/ai/assistant/chat", headers=key, json={"pesan": ""})
    if bad is not None:
        checks.append(Check("input tidak valid -> 422", bad.status_code == 422, f"status {bad.status_code}"))

    summary = call("POST /ai/survey/summary", "POST", "/ai/survey/summary", headers=key, json={
        "dari": "2026-11-16", "sampai": "2026-11-22",
        "survei": [{"rating": 2, "komentar": "Nunggu makanannya lama", "sentimen": "negatif",
                    "kategori": ["waktu_tunggu"], "waktu": "2026-11-20T06:00:00.000Z"}]})
    if summary is not None:
        body = _json(summary) if summary.status_code == 200 else {}
        ok = summary.status_code == 200 and set(body) == {"ringkasan", "poin_positif", "poin_perbaikan", "model_versi"}
        checks.append(Check("POST /ai/survey/summary", ok,
                            f"model_versi = {body.get('model_versi')}" if ok else f"status {summary.status_code}"))
    return checks


def _json(resp: httpx.Response) -> dict:
    try:
        body = resp.json()
    except ValueError:
        return {}
    return body if isinstance(body, dict) else {}


def render_checks(title: str, checks: list[Check]) -> str:
    lines = [title]
    for check in checks:
        lines.append(f"  [{'OK' if check.ok else 'GAGAL'}] {check.name}: {check.detail}")
    return "\n".join(lines)
