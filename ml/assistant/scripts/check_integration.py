"""Periksa integrasi dengan backend dan layanan AI sesuai docs/kontrak-api.md.

Contoh:
    python scripts/check_integration.py live-status        # layanan AI -> backend (BACKEND_BASE_URL, INTERNAL_API_KEY)
    python scripts/check_integration.py ai                 # backend -> layanan AI di http://localhost:8001
    python scripts/check_integration.py ai --base-url http://localhost:8001 --key <AI_SERVICE_API_KEY>
    python scripts/check_integration.py all

Kode keluar 0 bila semua pemeriksaan lolos, 1 bila ada yang gagal.
"""

import argparse
import sys

import httpx

import _bootstrap  # noqa: F401

from sumping_ai.config import get_settings
from sumping_ai.integration import check_live_status, render_checks, smoke_ai_service


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("target", choices=["live-status", "ai", "all"])
    parser.add_argument("--base-url", default="http://localhost:8001", help="alamat layanan AI untuk target 'ai'")
    parser.add_argument("--key", help="bawaan: AI_SERVICE_API_KEY dari .env")
    args = parser.parse_args()
    settings = get_settings()
    failed = False

    if args.target in ("live-status", "all"):
        checks = check_live_status(settings.backend_base_url, settings.live_status_path, settings.backend_api_key)
        print(render_checks(f"Layanan AI -> backend ({settings.backend_base_url}{settings.live_status_path})", checks))
        failed |= not all(c.ok for c in checks)

    if args.target in ("ai", "all"):
        key = args.key or settings.ai_api_key
        if not key:
            print("AI_SERVICE_API_KEY kosong: isi di .env atau beri --key", file=sys.stderr)
            return 1
        with httpx.Client(base_url=args.base_url, timeout=30) as client:
            checks = smoke_ai_service(client, key)
        print(render_checks(f"Backend -> layanan AI ({args.base_url})", checks))
        failed |= not all(c.ok for c in checks)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
