"""Pengambil ulasan publik Google Maps, SATU KALI JALAN per cabang, untuk keperluan akademik.

Contoh:
    python scripts/scrape_gmaps_reviews.py --place-url "<URL Google Maps Cabang 2>" --cabang cabang2
    python scripts/scrape_gmaps_reviews.py --place-url "<URL Cabang 1>" --cabang cabang1 --max-reviews 800

Batasan yang dipegang skrip ini (jangan diubah):
- Satu halaman, satu browser, berurutan; jeda acak 1,5-3,5 detik di tiap guliran.
- Tanpa proxy, tanpa rotasi akun, tanpa penyamaran browser.
- Jika CAPTCHA atau halaman blokir terdeteksi: BERHENTI, simpan hasil sementara, catat di log.
  Tidak ada upaya melewatinya.
- Nama, foto, tautan profil, jumlah ulasan, dan status Local Guide pengulas tidak pernah dibaca.
  ID ulasan disimpan sebagai hash SHA-256. HTML halaman tidak pernah ditulis ke disk.
- Sekali jalan per cabang: jika file hasil cabang itu sudah ada, skrip menolak jalan (kecuali
  --allow-rerun, mis. karena selector rusak dan hasil sebelumnya kosong).
- Hasil ada di data/reviews/raw/ (masuk .gitignore): tidak di-commit, tidak dibagikan di luar tim.
"""

import argparse
import csv
import logging
import random
import sys
import time
from collections import Counter
from datetime import datetime
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import _bootstrap  # noqa: F401

from sumping_ai.config import get_settings
from sumping_ai.reviews.gmaps_parser import (OUTPUT_COLUMNS, load_selectors, looks_blocked, looks_limited,
                                             parse_reviews_html)

SCROLL_PAUSE_RANGE = (1.5, 3.5)
MAX_IDLE_SCROLLS = 8
PARTIAL_SAVE_EVERY = 10  # guliran
log = logging.getLogger("scrape_gmaps")


def with_language(url: str, lang: str = "id") -> str:
    parts = urlsplit(url)
    query = dict(parse_qsl(parts.query, keep_blank_values=True))
    query["hl"] = lang
    return urlunsplit(parts._replace(query=urlencode(query)))


def pause(low: float = SCROLL_PAUSE_RANGE[0], high: float = SCROLL_PAUSE_RANGE[1]) -> None:
    time.sleep(random.uniform(low, high))


def write_csv(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8-sig", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=OUTPUT_COLUMNS)
        writer.writeheader()
        writer.writerows(rows)


def first_visible(page, selectors: list[str], timeout_ms: int = 2500):
    for selector in selectors:
        try:
            locator = page.locator(selector).first
            locator.wait_for(state="visible", timeout=timeout_ms)
            return locator
        except Exception:  # noqa: BLE001 - coba selector berikutnya
            continue
    return None


def visible_text(page) -> str:
    try:
        return page.inner_text("body", timeout=3000)
    except Exception:  # noqa: BLE001
        return ""


def is_blocked(page, selectors: dict) -> bool:
    if looks_blocked(page.url, visible_text(page), selectors):
        return True
    return any(page.locator(sel).count() > 0 for sel in selectors.get("block_dom_selectors", []))


def choose_sort(page, selectors: dict, sort: str) -> bool:
    button = first_visible(page, selectors["sort_button"])
    if button is None:
        return False
    button.click()
    pause(0.8, 1.6)
    option = selectors["sort_options"][sort]
    for item_selector in selectors["sort_menu_items"]:
        items = page.locator(item_selector)
        count = items.count()
        if count == 0:
            continue
        for i in range(count):
            label = (items.nth(i).inner_text() or "").strip().lower()
            if any(label.startswith(text.lower()) for text in option["labels"]):
                items.nth(i).click()
                return True
        if option["index"] < count:  # cadangan: posisi di menu
            items.nth(option["index"]).click()
            return True
    return False


def find_scroll_container(page, selectors: dict):
    """Elemen yang digulir: selector yang dikenal, atau induk kartu ulasan pertama yang bisa digulir."""
    for selector in selectors["scroll_container"]:
        locator = page.locator(selector).first
        if locator.count() and locator.evaluate("el => el.scrollHeight > el.clientHeight"):
            return locator.element_handle()
    handle = page.evaluate_handle(
        """(sel) => {
            let el = document.querySelector(sel);
            while (el && el !== document.body) {
                const style = getComputedStyle(el);
                if (el.scrollHeight > el.clientHeight + 20 && /(auto|scroll)/.test(style.overflowY)) return el;
                el = el.parentElement;
            }
            return null;
        }""", selectors["review_item"][0])
    return handle.as_element()


def expand_truncated(page, selectors: dict) -> None:
    for selector in selectors["more_buttons"]:
        buttons = page.locator(selector)
        # Dari belakang: tombol yang hilang setelah diklik tidak menggeser indeks tombol sebelumnya.
        for i in reversed(range(min(buttons.count(), 60))):
            try:
                buttons.nth(i).click(timeout=800)
            except Exception:  # noqa: BLE001 - tombol sudah hilang / tertutup
                continue


def scrape(args, selectors: dict, out_path: Path) -> tuple[list[dict], str]:
    from playwright.sync_api import sync_playwright

    retrieved_at = datetime.now().astimezone()
    rows: list[dict] = []
    stop_reason = "selesai"

    def collect(page) -> list[dict]:
        container_html = page.evaluate(
            "(sel) => Array.from(document.querySelectorAll(sel)).map(e => e.outerHTML).join('\\n')",
            selectors["review_item"][0])
        return parse_reviews_html(container_html, selectors, cabang=args.cabang, retrieved_at=retrieved_at)

    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=args.headless)
        context = browser.new_context(locale="id-ID", viewport={"width": 1280, "height": 900})
        page = context.new_page()
        try:
            page.goto(with_language(args.place_url), wait_until="domcontentloaded", timeout=60000)
            pause()
            if is_blocked(page, selectors):
                return rows, "captcha_atau_blokir_saat_membuka"

            consent = first_visible(page, selectors["consent_buttons"], timeout_ms=3000)
            if consent is not None:
                consent.click()
                pause()

            tab = first_visible(page, selectors["reviews_tab"], timeout_ms=15000)
            if tab is None:
                if looks_limited(visible_text(page), selectors):
                    return rows, ("tampilan_terbatas_google (tab ulasan tidak tersedia; mode headless mendapat tampilan "
                                  "terbatas, jalankan tanpa --headless)")
                return rows, "tab_ulasan_tidak_ditemukan (periksa URL atau selector reviews_tab)"
            tab.click()
            pause()

            if not choose_sort(page, selectors, args.sort):
                log.warning("urutan '%s' tidak bisa dipilih; memakai urutan bawaan halaman", args.sort)
            pause()

            try:
                page.wait_for_selector(selectors["review_item"][0], timeout=20000)
            except Exception:  # noqa: BLE001
                return rows, "kartu_ulasan_tidak_ditemukan (periksa selector review_item)"
            if looks_limited(visible_text(page), selectors):
                # Tanpa login Google hanya menampilkan beberapa ulasan; ambil yang terlihat lalu berhenti.
                expand_truncated(page, selectors)
                rows = collect(page)[:args.max_reviews]
                return rows, (f"tampilan_terbatas_google (tanpa login hanya {len(rows)} ulasan terlihat; pakai ekspor "
                              "pemilik lewat scripts/import_owner_reviews.py atau template manual)")
            container = find_scroll_container(page, selectors)
            if container is None:
                return rows, "panel_gulir_tidak_ditemukan (periksa selector scroll_container)"

            idle, scrolls, last_count = 0, 0, 0
            while True:
                if is_blocked(page, selectors):
                    stop_reason = "captcha_atau_blokir"
                    log.warning("CAPTCHA/halaman blokir terdeteksi: berhenti dan menyimpan hasil sementara")
                    break
                expand_truncated(page, selectors)
                # Hitung kartu unik di halaman (murah); HTML baru diurai saat simpan sementara dan di akhir.
                count = page.evaluate(
                    "([sel, attr]) => new Set(Array.from(document.querySelectorAll(sel))"
                    ".map(e => e.getAttribute(attr))).size",
                    [selectors["review_item"][0], selectors.get("review_id_attr", "data-review-id")])
                if count >= args.max_reviews:
                    stop_reason = "jumlah_maksimum_tercapai"
                    break
                idle = idle + 1 if count == last_count else 0
                last_count = count
                if idle >= MAX_IDLE_SCROLLS:
                    stop_reason = f"tidak_ada_ulasan_baru_setelah_{MAX_IDLE_SCROLLS}_guliran"
                    break
                container.evaluate("el => el.scrollTo(0, el.scrollHeight)")
                scrolls += 1
                if scrolls % PARTIAL_SAVE_EVERY == 0:
                    rows = collect(page)
                    write_csv(out_path, rows)
                    log.info("guliran %d: %d ulasan (tersimpan sementara)", scrolls, len(rows))
                pause()
            final = collect(page)
            if len(final) >= len(rows):  # halaman blokir tidak boleh menimpa hasil sementara
                rows = final
            rows = rows[:args.max_reviews]
        except KeyboardInterrupt:
            stop_reason = "dihentikan_pengguna"
        except Exception as exc:  # noqa: BLE001 - simpan apa yang sudah didapat
            stop_reason = f"error: {type(exc).__name__}"
            log.exception("kesalahan saat mengambil ulasan")
        finally:
            context.close()
            browser.close()
    return rows, stop_reason


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--place-url", required=True, help="URL Google Maps cabang (halaman tempat)")
    parser.add_argument("--cabang", required=True, choices=["cabang2", "cabang1"])
    parser.add_argument("--max-reviews", type=int, default=1500)
    parser.add_argument("--sort", choices=["newest", "lowest", "highest", "relevant"], default="newest")
    # Bawaan: browser terlihat. Mode headless mendapat "tampilan terbatas" tanpa tab Ulasan (dicek 24 Nov 2026).
    parser.add_argument("--headless", action=argparse.BooleanOptionalAction, default=False)
    parser.add_argument("--out", help="bawaan: data/reviews/raw/gmaps_<cabang>_<YYYYMMDD>.csv")
    parser.add_argument("--allow-rerun", action="store_true",
                        help="izinkan jalan lagi walau sudah ada hasil untuk cabang ini (mis. selector baru diperbaiki)")
    args = parser.parse_args()

    settings = get_settings()
    raw_dir = settings.reviews_dir / "raw"
    out_path = Path(args.out) if args.out else raw_dir / f"gmaps_{args.cabang}_{datetime.now():%Y%m%d}.csv"
    raw_dir.mkdir(parents=True, exist_ok=True)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s",
                        handlers=[logging.StreamHandler(),
                                  logging.FileHandler(raw_dir / f"scrape_{args.cabang}.log", encoding="utf-8")])

    previous = sorted(raw_dir.glob(f"gmaps_{args.cabang}_*.csv"))
    if previous and not args.allow_rerun:
        log.error("Sudah ada hasil untuk %s: %s. Skrip ini dijalankan sekali per cabang. Pakai --allow-rerun hanya "
                  "bila hasil sebelumnya gagal/kosong.", args.cabang, ", ".join(p.name for p in previous))
        return 3

    selectors = load_selectors(Path(__file__).with_name("scraper_selectors.yaml"))
    log.info("mulai: cabang=%s sort=%s max=%d headless=%s", args.cabang, args.sort, args.max_reviews, args.headless)
    rows, stop_reason = scrape(args, selectors, out_path)
    write_csv(out_path, rows)

    ratings = Counter(row["rating"] for row in rows)
    with_text = sum(bool(row["teks_ulasan"]) for row in rows)
    print("\n=== Ringkasan pengambilan ulasan ===")
    print(f"Cabang             : {args.cabang}")
    print(f"Jumlah ulasan      : {len(rows)} (berisi teks: {with_text}, hanya rating: {len(rows) - with_text})")
    print("Distribusi rating  : " + ", ".join(f"{star}*={ratings.get(star, 0)}" for star in (5, 4, 3, 2, 1)))
    print(f"Berhenti karena    : {stop_reason}")
    print(f"File               : {out_path}")
    log.info("selesai: %d ulasan, berhenti karena %s", len(rows), stop_reason)
    if rows and not with_text:
        print("PERINGATAN: semua teks kosong. Kemungkinan selector `text` rusak; lihat README bagian 'Jika selector rusak'.")
    return 2 if stop_reason.startswith(("captcha", "error")) else (0 if rows else 1)


if __name__ == "__main__":
    sys.exit(main())
