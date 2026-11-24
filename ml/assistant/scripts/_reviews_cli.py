"""Argumen bersama skrip pipeline ulasan: lokasi data dan laporan, serta mode demo."""

import argparse
from dataclasses import dataclass
from pathlib import Path

from sumping_ai.config import get_settings

DEMO_NOTE = ("DATA DEMO SINTETIS, BUKAN ULASAN ASLI. Dibuat `scripts/make_demo_reviews.py` hanya untuk membuktikan "
             "pipeline berjalan. Angka di laporan ini tidak boleh dikutip sebagai hasil.")


@dataclass
class Dirs:
    data: Path       # berisi raw/, processed/, labeling/
    reports: Path
    docs: Path
    note: str

    @property
    def raw(self) -> Path:
        return self.data / "raw"

    @property
    def processed(self) -> Path:
        return self.data / "processed"

    @property
    def labeling(self) -> Path:
        return self.data / "labeling"


def add_dir_args(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--demo", action="store_true",
                        help="pakai data/reviews/demo dan reports/demo (data sintetis untuk uji alur)")
    parser.add_argument("--data-dir", help="bawaan: data/reviews")
    parser.add_argument("--reports-dir", help="bawaan: reports")


def resolve_dirs(args: argparse.Namespace) -> Dirs:
    settings = get_settings()
    if args.demo:
        dirs = Dirs(settings.reviews_dir / "demo", settings.reports_dir / "demo", settings.reports_dir / "demo", DEMO_NOTE)
    else:
        dirs = Dirs(settings.reviews_dir, settings.reports_dir, settings.docs_dir, "")
    if args.data_dir:
        dirs.data = Path(args.data_dir)
    if args.reports_dir:
        # Folder laporan khusus (mis. uji coba di folder sementara): kamus data ikut ke sana, bukan ke docs/ repo.
        dirs.reports = Path(args.reports_dir)
        dirs.docs = dirs.reports
    for path in (dirs.raw, dirs.processed, dirs.labeling, dirs.reports, dirs.docs):
        path.mkdir(parents=True, exist_ok=True)
    return dirs
