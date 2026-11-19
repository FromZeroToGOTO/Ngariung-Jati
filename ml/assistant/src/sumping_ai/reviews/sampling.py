"""Pembuatan file pelabelan manual dan penguncian set uji.

Alur: make_label_files() -> dua pelabel mengisi CSV -> agreement.py (kappa) -> merge_labels() ->
write_lock(). Eksperimen klasifikasi wajib memanggil verify_lock() sebelum memakai set uji.
"""

from __future__ import annotations

import hashlib
import json
import random
from datetime import datetime
from pathlib import Path
from typing import Optional

import pandas as pd

from .weak_labels import CATEGORIES, SENTIMENTS

CATEGORY_COLUMNS = [f"kat_{c}" for c in CATEGORIES]
LABEL_COLUMNS = ["sentimen"] + CATEGORY_COLUMNS
LABEL_FILE_COLUMNS = ["review_id", "teks_ulasan", "bahasa", "overlap"] + LABEL_COLUMNS + ["catatan"]
LOCKED_COLUMNS = ["review_id", "cabang", "rating", "bahasa", "teks_ulasan"] + LABEL_COLUMNS + ["pelabel"]


class LockError(RuntimeError):
    """Set uji tidak cocok dengan hash yang dikunci."""


# --------------------------------------------------------------------------- sampling bertingkat
def stratified_sample(df: pd.DataFrame, n: int, seed: int = 42, by: tuple[str, ...] = ("rating", "bahasa")) -> pd.DataFrame:
    """Sampel acak bertingkat proporsional (metode sisa terbesar), minimal 1 per strata bila memungkinkan."""
    if n >= len(df):
        return df.sample(frac=1.0, random_state=seed).reset_index(drop=True)
    groups = {key: group for key, group in df.groupby(list(by), sort=True)}
    total = len(df)
    exact = {key: n * len(group) / total for key, group in groups.items()}
    alloc = {key: min(len(groups[key]), max(1, int(value))) for key, value in exact.items()}
    while sum(alloc.values()) > n:  # terlalu banyak strata kecil: kurangi dari alokasi terbesar
        key = max(alloc, key=lambda k: (alloc[k], str(k)))
        alloc[key] -= 1
    remainders = sorted(groups, key=lambda k: (-(exact[k] - int(exact[k])), str(k)))
    while sum(alloc.values()) < n:
        progressed = False
        for key in remainders:
            if sum(alloc.values()) >= n:
                break
            if alloc[key] < len(groups[key]):
                alloc[key] += 1
                progressed = True
        if not progressed:
            break
    parts = [groups[key].sample(n=count, random_state=seed) for key, count in alloc.items() if count > 0]
    return pd.concat(parts).sample(frac=1.0, random_state=seed).reset_index(drop=True)


def make_label_files(clean: pd.DataFrame, *, n: int = 300, overlap: int = 50, seed: int = 42,
                     include_irrelevant: bool = False) -> tuple[pd.DataFrame, pd.DataFrame, dict]:
    """Kembalikan (label_roy, label_daffa, manifest). Baris overlap ada di kedua file; sisanya dibagi rata."""
    # Komentar augmentasi buatan LLM (sumber=sintetis) tidak pernah boleh masuk set uji.
    pool = clean[clean["sumber"].ne("sintetis")] if "sumber" in clean.columns else clean
    if not include_irrelevant and "tidak_relevan" in pool.columns:
        pool = pool[~pool["tidak_relevan"].astype(bool)]
    sample = stratified_sample(pool, n, seed)
    overlap = min(overlap, len(sample))
    overlap_rows = stratified_sample(sample, overlap, seed) if overlap else sample.iloc[0:0]
    overlap_ids = set(overlap_rows["review_id"])
    rest = sample[~sample["review_id"].isin(overlap_ids)].sample(frac=1.0, random_state=seed)
    half = (len(rest) + 1) // 2
    rng = random.Random(seed)

    def build(own: pd.DataFrame) -> pd.DataFrame:
        merged = pd.concat([overlap_rows, own])
        out = pd.DataFrame({"review_id": merged["review_id"], "teks_ulasan": merged["teks_ulasan"],
                            "bahasa": merged["bahasa"], "overlap": merged["review_id"].isin(overlap_ids)})
        for column in LABEL_COLUMNS + ["catatan"]:
            out[column] = ""
        order = list(range(len(out)))
        rng.shuffle(order)  # baris overlap tidak mengelompok di atas
        return out.iloc[order].reset_index(drop=True)[LABEL_FILE_COLUMNS]

    roy, daffa = build(rest.iloc[:half]), build(rest.iloc[half:])
    manifest = {
        "seed": seed, "n_diminta": n, "n_total": len(sample), "n_overlap": overlap,
        "n_roy": len(roy), "n_daffa": len(daffa),
        "strata": ["rating", "bahasa"],
        "test_ids": sorted(sample["review_id"]), "overlap_ids": sorted(overlap_ids),
        "catatan": "Kolom rating sengaja tidak disertakan di file pelabelan agar label manual tidak terpengaruh bintang.",
    }
    return roy, daffa, manifest


def load_test_ids(labeling_dir: Path) -> set[str]:
    manifest = Path(labeling_dir) / "label_manifest.json"
    if not manifest.exists():
        return set()
    return set(json.loads(manifest.read_text(encoding="utf-8")).get("test_ids", []))


# --------------------------------------------------------------------------- validasi & gabung label
def normalize_labels(df: pd.DataFrame) -> pd.DataFrame:
    out = df.copy()
    out["sentimen"] = out["sentimen"].astype(str).str.strip().str.lower()
    for column in CATEGORY_COLUMNS:
        out[column] = out[column].astype(str).str.strip().str.lower().map(
            {"1": 1, "1.0": 1, "ya": 1, "y": 1, "true": 1, "x": 1, "0": 0, "0.0": 0, "tidak": 0, "t": 0, "false": 0,
             "": None, "nan": None})
    return out


def label_problems(df: pd.DataFrame, who: str) -> list[str]:
    """Daftar masalah pengisian label (kosong atau nilai tidak sah). Kosong = siap dipakai."""
    problems = []
    norm = normalize_labels(df)
    bad_sentiment = norm[~norm["sentimen"].isin(SENTIMENTS)]
    if len(bad_sentiment):
        problems.append(f"{who}: {len(bad_sentiment)} baris sentimen kosong/tidak sah (isi: positif, netral, negatif)")
    for column in CATEGORY_COLUMNS:
        missing = int(norm[column].isna().sum())
        if missing:
            problems.append(f"{who}: {missing} baris {column} kosong/tidak sah (isi: 1 atau 0)")
    no_category = norm[(norm[CATEGORY_COLUMNS].fillna(0).sum(axis=1) == 0)]
    if len(no_category) and not problems:
        problems.append(f"{who}: {len(no_category)} baris tanpa kategori sama sekali (minimal satu, pakai kat_lainnya)")
    return problems


def merge_labels(roy: pd.DataFrame, daffa: pd.DataFrame, clean: pd.DataFrame, *,
                 resolved: Optional[pd.DataFrame] = None, tie_break: Optional[str] = None) -> pd.DataFrame:
    """Gabungkan label final. Baris overlap yang berbeda harus diselesaikan lewat `resolved`
    (hasil diskusi) atau `tie_break` ('roy'/'daffa')."""
    problems = label_problems(roy, "label_roy") + label_problems(daffa, "label_daffa")
    if problems:
        raise ValueError("Label belum lengkap:\n- " + "\n- ".join(problems))
    roy_n, daffa_n = normalize_labels(roy).set_index("review_id"), normalize_labels(daffa).set_index("review_id")
    resolved_n = normalize_labels(resolved).set_index("review_id") if resolved is not None and len(resolved) else None
    rows, unresolved = [], []
    for review_id in sorted(set(roy_n.index) | set(daffa_n.index)):
        in_roy, in_daffa = review_id in roy_n.index, review_id in daffa_n.index
        if in_roy and in_daffa:
            a, b = roy_n.loc[review_id, LABEL_COLUMNS], daffa_n.loc[review_id, LABEL_COLUMNS]
            if a.tolist() == b.tolist():
                labels, who = a, "roy+daffa"
            elif resolved_n is not None and review_id in resolved_n.index:
                labels, who = resolved_n.loc[review_id, LABEL_COLUMNS], "disepakati"
            elif tie_break in ("roy", "daffa"):
                labels, who = (a, "roy") if tie_break == "roy" else (b, "daffa")
            else:
                unresolved.append(review_id)
                continue
        else:
            labels, who = (roy_n.loc[review_id, LABEL_COLUMNS], "roy") if in_roy else (daffa_n.loc[review_id, LABEL_COLUMNS], "daffa")
        rows.append({"review_id": review_id, **labels.to_dict(), "pelabel": who})
    if unresolved:
        raise ValueError(f"{len(unresolved)} baris overlap masih berbeda antarpelabel. Selesaikan di "
                         "labeling/overlap_resolved.csv (lihat reports/label_agreement.md) atau pakai --tie-break.")
    merged = pd.DataFrame(rows).merge(clean[["review_id", "cabang", "rating", "bahasa", "teks_ulasan"]],
                                      on="review_id", how="left", validate="one_to_one")
    if merged["teks_ulasan"].isna().any():
        raise ValueError("Ada review_id di file label yang tidak ditemukan di reviews_clean.csv")
    for column in CATEGORY_COLUMNS:
        merged[column] = merged[column].astype(int)
    return merged[LOCKED_COLUMNS].sort_values("review_id").reset_index(drop=True)


# --------------------------------------------------------------------------- kunci
def file_sha256(path: Path) -> str:
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def write_lock(test_set_path: Path, lock_path: Path, *, note: str = "") -> dict:
    df = pd.read_csv(test_set_path, dtype=str, keep_default_na=False)
    lock = {"file": Path(test_set_path).name, "sha256": file_sha256(test_set_path), "n_rows": len(df),
            "columns": list(df.columns), "locked_at": datetime.now().astimezone().isoformat(timespec="seconds"),
            "note": note}
    Path(lock_path).write_text(json.dumps(lock, ensure_ascii=False, indent=2), encoding="utf-8")
    return lock


def verify_lock(test_set_path: Path, lock_path: Optional[Path] = None) -> dict:
    """Wajib dipanggil eksperimen klasifikasi sebelum memakai set uji. Melempar LockError bila berubah."""
    test_set_path = Path(test_set_path)
    lock_path = Path(lock_path) if lock_path else test_set_path.with_name("test_set.lock")
    if not lock_path.exists():
        raise LockError(f"File kunci tidak ada: {lock_path}. Jalankan scripts/lock_test_set.py lebih dulu.")
    lock = json.loads(lock_path.read_text(encoding="utf-8"))
    actual = file_sha256(test_set_path)
    if actual != lock["sha256"]:
        raise LockError(f"Set uji berubah sejak dikunci ({lock['locked_at']}): hash {actual[:12]}... != {lock['sha256'][:12]}...")
    return lock


def load_locked_test_set(test_set_path: Path, lock_path: Optional[Path] = None) -> pd.DataFrame:
    """Muat set uji setelah verifikasi hash (dipakai Daffa untuk eksperimen klasifikasi)."""
    verify_lock(test_set_path, lock_path)
    return pd.read_csv(test_set_path, keep_default_na=False)
