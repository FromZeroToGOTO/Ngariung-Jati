"""Agar skrip bisa dijalankan tanpa `pip install -e .`: tambahkan folder src/ ke sys.path."""

import sys
from pathlib import Path

SRC = Path(__file__).resolve().parents[1] / "src"
if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))

# Konsol Windows sering memakai cp1252; paksa UTF-8 agar teks Indonesia/emoji tidak memicu error.
for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        _stream.reconfigure(encoding="utf-8", errors="replace")
