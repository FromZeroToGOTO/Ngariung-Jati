"""Evaluasi ringkasan survei mingguan.

Mengikuti rencana uji Project Plan: "Bandingkan ringkasan dengan statistik minggu tersebut, lalu coba minggu
tanpa data", dengan kriteria "ringkasan tidak memuat keluhan yang tidak ada di data, dan minggu tanpa data
menampilkan pesan". Untuk tiap minggu dicatat: apakah narasi akhir lolos validasi angka dan kategori, apakah
`poin_perbaikan` hanya memuat kategori yang benar-benar dikeluhkan, dan (bila memakai LLM) berapa percobaan
yang dibutuhkan sebelum narasi diterima atau jatuh ke templat.
"""

from __future__ import annotations

import math
from datetime import date, timedelta
from typing import Optional

import pandas as pd

from .weekly_summary import CATEGORIES, CATEGORY_LABELS, EMPTY_MESSAGE, MAX_WORDS, MIN_WORDS, validate_narrative

_LABEL_TO_CATEGORY = {CATEGORY_LABELS[c].capitalize(): c for c in CATEGORIES}


def week_start(day: date) -> date:
    return day - timedelta(days=day.weekday())


def pick_weeks(df: pd.DataFrame, max_weeks: int = 8) -> list[date]:
    """Minggu Senin–Minggu dengan respons terbanyak (seri: minggu lebih awal), diurutkan kronologis."""
    if df.empty:
        return []
    counts = df["tanggal"].map(week_start).value_counts()
    ranked = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[:max_weeks]
    return sorted(week for week, _ in ranked)


def empty_week(df: pd.DataFrame) -> date:
    """Senin setelah tanggal data terakhir, dijamin tanpa respons."""
    last = max(df["tanggal"]) if len(df) else date.today()
    return week_start(last) + timedelta(days=7)


def improvement_categories(points: list[str]) -> set[str]:
    """Kategori di awal tiap `poin_perbaikan` ("Waktu tunggu (4 dari 5 ...")."""
    found = set()
    for point in points:
        label = point.split(" (", 1)[0]
        if label in _LABEL_TO_CATEGORY:
            found.add(_LABEL_TO_CATEGORY[label])
    return found


def evaluate_week(summarizer, df: pd.DataFrame, start: date) -> dict:
    result, trace = summarizer.summarize_detailed(df, start)
    stats = result["statistik"]
    row = {"week": start.isoformat(), "total": stats["total"], "model_versi": result["model_versi"],
           "attempts": trace["attempts"], "llm_error": trace["llm_error"], "latency_ms": trace["latency_ms"]}
    if stats["total"] == 0:
        row["empty_ok"] = (result["ringkasan"] == EMPTY_MESSAGE and not result["poin_positif"]
                           and not result["poin_perbaikan"])
        return row
    complained = {c for c, n in stats["complaints_by_category"].items() if n > 0}
    final_problems = validate_narrative(result["ringkasan"], stats)
    words = len(result["ringkasan"].split())
    row.update({
        "llm_used": result["model_versi"] != "templat",
        "first_attempt_ok": bool(trace["problems"]) and not trace["problems"][0],
        "first_attempt_problems": trace["problems"][0] if trace["problems"] else [],
        "final_valid": not final_problems,
        "final_problems": final_problems,
        "complaints_from_data": improvement_categories(result["poin_perbaikan"]) <= complained,
        "at_most_three": len(result["poin_perbaikan"]) <= 3,
        "words": words,
        "length_ok": MIN_WORDS <= words <= MAX_WORDS,
        "top_complaints": [c["category"] for c in stats["top_complaints"]],
    })
    return row


def _rate(values: list[bool]) -> Optional[float]:
    return round(sum(values) / len(values), 4) if values else None


def _p50(values: list[int]) -> Optional[int]:
    if not values:
        return None
    ordered = sorted(values)
    return ordered[max(1, math.ceil(0.5 * len(ordered))) - 1]


def evaluate_summaries(summarizer, df: pd.DataFrame, weeks: list[date]) -> tuple[list[dict], dict]:
    rows = [evaluate_week(summarizer, df, week) for week in weeks]
    data_rows = [r for r in rows if r["total"]]
    empty_rows = [r for r in rows if not r["total"]]
    llm_rows = [r for r in data_rows if r["attempts"]]
    summary = {
        "weeks_with_data": len(data_rows),
        "empty_weeks": len(empty_rows),
        "final_valid_rate": _rate([r["final_valid"] for r in data_rows]),
        "complaints_from_data_rate": _rate([r["complaints_from_data"] and r["at_most_three"] for r in data_rows]),
        "length_ok_rate": _rate([r["length_ok"] for r in data_rows]),
        "empty_ok_rate": _rate([r["empty_ok"] for r in empty_rows]),
        "llm_weeks": len(llm_rows),
        "llm_first_attempt_ok_rate": _rate([r["first_attempt_ok"] for r in llm_rows]),
        "llm_accepted_rate": _rate([r["llm_used"] for r in llm_rows]),
        "template_fallbacks": sum(1 for r in data_rows if not r["llm_used"]),
        "llm_errors": sum(1 for r in rows if r["llm_error"]),
        "avg_attempts": round(sum(r["attempts"] for r in llm_rows) / len(llm_rows), 2) if llm_rows else None,
        "latency_p50_ms": _p50([r["latency_ms"] for r in llm_rows]),
    }
    return rows, summary


def _pct(value: Optional[float]) -> str:
    return "-" if value is None else f"{value * 100:.1f}%"


def render_report(meta: dict, rows: list[dict], summary: dict) -> str:
    llm = meta.get("provider") not in (None, "none")
    lines = [
        "# Evaluasi ringkasan survei mingguan",
        "",
        f"Dibuat: {meta['timestamp']}. Data: `{meta['input']}` ({meta['n_rows']} respons). "
        f"Penulis narasi: {meta['narrator']}.",
        "",
    ]
    if meta.get("demo"):
        lines += ["> **Data demo sintetis**, bukan survei asli. Laporan ini membuktikan mekanisme ringkasan; jalankan ulang "
                  "dengan data survei asli untuk angka final.", ""]
    lines += [
        "Kriteria Project Plan: ringkasan tidak memuat keluhan yang tidak ada di data, dan minggu tanpa data menampilkan pesan.",
        "",
        "| Metrik | Hasil | Target |",
        "| --- | --- | --- |",
        f"| Minggu berisi data / minggu kosong | {summary['weeks_with_data']} / {summary['empty_weeks']} | - |",
        f"| Narasi akhir lolos validasi angka dan kategori | {_pct(summary['final_valid_rate'])} | 100% |",
        f"| `poin_perbaikan` hanya kategori yang dikeluhkan (maks. 3) | {_pct(summary['complaints_from_data_rate'])} | 100% |",
        f"| Panjang narasi {MIN_WORDS}-{MAX_WORDS} kata | {_pct(summary['length_ok_rate'])} | 100% |",
        f"| Minggu kosong menampilkan \"{EMPTY_MESSAGE}\" | {_pct(summary['empty_ok_rate'])} | 100% |",
    ]
    if llm:
        lines += [
            f"| Narasi LLM diterima pada percobaan pertama | {_pct(summary['llm_first_attempt_ok_rate'])} | - |",
            f"| Narasi LLM diterima (setelah regenerasi bila perlu) | {_pct(summary['llm_accepted_rate'])} | - |",
            f"| Jatuh ke narasi templat | {summary['template_fallbacks']} minggu | - |",
            f"| Rata-rata percobaan LLM per minggu | {summary['avg_attempts'] if summary['avg_attempts'] is not None else '-'} | maks. 3 |",
            f"| Panggilan LLM gagal | {summary['llm_errors']} | 0 |",
            f"| Latensi p50 per ringkasan | {summary['latency_p50_ms'] if summary['latency_p50_ms'] is not None else '-'} ms | - |",
        ]
    lines += ["", "## Per minggu", "", "| Minggu mulai | Respons | Keluhan teratas | Narasi | Percobaan | Lolos | Catatan |",
              "| --- | --- | --- | --- | --- | --- | --- |"]
    for r in rows:
        if not r["total"]:
            lines.append(f"| {r['week']} | 0 | - | pesan minggu kosong | 0 | {'ya' if r['empty_ok'] else 'TIDAK'} | - |")
            continue
        note = "; ".join(r["first_attempt_problems"])[:120] if r["first_attempt_problems"] else ""
        if r["llm_error"]:
            note = f"LLM gagal ({r['llm_error']})"
        top = ", ".join(r["top_complaints"]) or "-"
        ok = "ya" if r["final_valid"] and r["complaints_from_data"] and r["length_ok"] else "TIDAK"
        lines.append(f"| {r['week']} | {r['total']} | {top} | {r['model_versi']} | {r['attempts']} | {ok} | {note} |")
    lines += ["", "Kolom \"Catatan\" berisi alasan penolakan narasi LLM pada percobaan pertama (bila ada). Narasi yang "
              "ditolak ditulis ulang maksimal dua kali, lalu diganti narasi templat yang dijamin hanya memakai angka "
              "dan kategori dari statistik.", ""]
    return "\n".join(lines)
