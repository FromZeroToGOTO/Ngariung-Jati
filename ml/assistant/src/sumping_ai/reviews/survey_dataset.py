"""Dataset klasifikasi survei milik Daffa (`ml/survei/data/dataset_uji_latih_v4.xlsx`): validasi, kunci hash set
uji, dan pemeriksaan dua pelabel.

Skema label mengikuti kontrak layanan: sentimen positif/negatif/campuran (`label_3kelas`), sentimen 2 kelas
(`label`, untuk campuran = kesan yang lebih dominan), dan 8 kategori multi-label `kat_*`. Ini berbeda dari skema lama
pipeline ulasan di folder ini (positif/netral/negatif + 5 kategori).

Semua fungsi bekerja pada DataFrame; membaca dan menulis xlsx ada di `scripts/survey_dataset.py`. Laporan yang
dihasilkan tidak pernah memuat teks ulasan, hanya id dan angka, sehingga boleh di-commit.
"""

from __future__ import annotations

from collections import Counter
from datetime import datetime

import pandas as pd
from rapidfuzz import fuzz

from .agreement import cohen_kappa, interpret_kappa
from .anonymize import find_identity_patterns
from .clean import (FORBIDDEN_COLUMN_RE, NEAR_DUPLICATE_MIN_CHARS, NEAR_DUPLICATE_THRESHOLD, dedup_key, has_content,
                    looks_relevant, normalize_text)
from .sampling import stratified_sample

SHEETS = {"uji": "Data_Uji", "latih": "Data_Latih", "cadangan": "Cadangan_Real"}
CATEGORIES = ["rasa_makanan", "waktu_tunggu", "pelayanan", "harga", "suasana_tempat", "fasilitas_kebersihan",
              "lokasi_akses", "lainnya"]
CATEGORY_COLUMNS = [f"kat_{c}" for c in CATEGORIES]
SENTIMENTS_3 = ("positif", "negatif", "campuran")
SENTIMENTS_2 = ("positif", "negatif")
LABEL_COLUMNS = ["label_3kelas", "label"] + CATEGORY_COLUMNS
LOCKED_COLUMNS = ["id", "cabang", "rating", "teks_ulasan"] + LABEL_COLUMNS
LABEL_SHEET_COLUMNS = ["id", "teks_ulasan"] + LABEL_COLUMNS + ["catatan"]
MAX_IDS_IN_REPORT = 25


def _text(value: object) -> str:
    return normalize_text(value)


def _real(df: pd.DataFrame) -> pd.DataFrame:
    return df[df["sumber"] == "asli"] if "sumber" in df.columns else df


# --------------------------------------------------------------------------- validasi
def _near_duplicate_pairs(left: pd.DataFrame, right: pd.DataFrame, *, same: bool) -> list[tuple[str, str]]:
    """Pasangan id yang teksnya sama persis atau hampir sama (aturan yang sama dengan `clean_reviews`)."""
    lk = [(i, dedup_key(_text(t))) for i, t in zip(left["id"], left["teks_ulasan"])]
    rk = [(i, dedup_key(_text(t))) for i, t in zip(right["id"], right["teks_ulasan"])]
    pairs = []
    for a_pos, (a_id, a_key) in enumerate(lk):
        if not a_key:
            continue
        for b_pos, (b_id, b_key) in enumerate(rk):
            if not b_key or (same and b_pos <= a_pos):
                continue
            if a_key == b_key or (
                    len(a_key) >= NEAR_DUPLICATE_MIN_CHARS and abs(len(a_key) - len(b_key)) <= 0.2 * len(a_key)
                    and fuzz.ratio(a_key, b_key) >= NEAR_DUPLICATE_THRESHOLD):
                pairs.append((a_id, b_id))
    return pairs


def _label_problems(df: pd.DataFrame) -> dict[str, list[str]]:
    problems: dict[str, list[str]] = {}

    def add(name: str, mask: pd.Series) -> None:
        problems[name] = df.loc[mask, "id"].tolist()

    add("label_3kelas di luar positif/negatif/campuran", ~df["label_3kelas"].isin(SENTIMENTS_3))
    add("label 2 kelas di luar positif/negatif", ~df["label"].isin(SENTIMENTS_2))
    add("label 2 kelas tidak sama dengan label_3kelas (bukan campuran)",
        df["label_3kelas"].isin(SENTIMENTS_2) & (df["label"] != df["label_3kelas"]))
    if "campuran" in df.columns:
        add("kolom campuran tidak cocok dengan label_3kelas",
            df["campuran"].astype(bool) != (df["label_3kelas"] == "campuran"))
    cats = df[CATEGORY_COLUMNS]
    add("nilai kat_* bukan 0/1", ~cats.isin([0, 1]).all(axis=1))
    add("tanpa kategori sama sekali", cats.sum(axis=1) == 0)
    return problems


def validate_dataset(sheets: dict[str, pd.DataFrame]) -> dict:
    """Pemeriksaan Project Plan (duplikat, kosong, tidak relevan, sisa identitas, distribusi rating) ditambah
    kebocoran data uji ke data latih dan konsistensi label. `sheets` berkunci `uji`, `latih`, `cadangan`."""
    uji, latih = sheets["uji"], sheets["latih"]
    cadangan = sheets.get("cadangan", pd.DataFrame(columns=uji.columns))
    latih_asli, latih_sintetis = _real(latih), latih[latih["sumber"] != "asli"]
    real = pd.concat([uji, latih_asli, _real(cadangan)], ignore_index=True)
    everything = pd.concat([uji, latih, cadangan], ignore_index=True)

    checks: list[dict] = []

    def check(name: str, ids: list, *, must_be_zero: bool = True, note: str = "") -> None:
        checks.append({"nama": name, "jumlah": len(ids), "wajib_nol": must_be_zero, "id": sorted(map(str, ids)),
                       "catatan": note})

    forbidden = [f"{key}:{col}" for key, df in sheets.items() for col in df.columns if FORBIDDEN_COLUMN_RE.search(col)]
    check("Kolom identitas pengulas (nama, foto, profil, tautan)", forbidden)
    check("Id ganda di seluruh sheet", [i for i, n in Counter(everything["id"]).items() if n > 1])
    if "review_hash" in real.columns:
        check("review_hash ganda di ulasan asli",
              [h[:12] for h, n in Counter(real["review_hash"].dropna()).items() if n > 1])
    check("Data uji bukan ulasan asli (sintetis masuk uji)", uji.loc[uji["sumber"] != "asli", "id"].tolist())
    check("Ulasan kosong (tanpa kata)", [i for i, t in zip(real["id"], real["teks_ulasan"]) if not has_content(_text(t))])
    check("Duplikat di dalam data uji", [f"{a}~{b}" for a, b in _near_duplicate_pairs(uji, uji, same=True)])
    check("Kebocoran: data uji mirip data latih asli",
          [f"{a}~{b}" for a, b in _near_duplicate_pairs(uji, latih_asli, same=False)])
    check("Kebocoran: data uji mirip data latih sintetis",
          [f"{a}~{b}" for a, b in _near_duplicate_pairs(uji, latih_sintetis, same=False)],
          note="sintetis yang menyalin ulasan uji membuat skor uji terlalu tinggi")
    check("Data uji mirip ulasan cadangan", [f"{a}~{b}" for a, b in _near_duplicate_pairs(uji, cadangan, same=False)],
          note="cadangan belum dipakai melatih, tetapi jangan dipindah ke data latih")
    check("Duplikat di dalam data latih asli",
          [f"{a}~{b}" for a, b in _near_duplicate_pairs(latih_asli, latih_asli, same=True)], must_be_zero=False)

    identity: dict[str, list[str]] = {}
    for i, t in zip(real["id"], real["teks_ulasan"]):
        for kind in find_identity_patterns(_text(t)):
            identity.setdefault(kind, []).append(i)
    for kind in ("kontak", "nama"):
        check(f"Sisa pola identitas di teks ({kind})", identity.get(kind, []), must_be_zero=(kind == "kontak"),
              note="" if kind == "kontak" else "heuristik daftar nama/sapaan; periksa manual, bisa nama menu atau tempat")
    check("Tidak menyebut hal terkait restoran", [i for i, t in zip(uji["id"], uji["teks_ulasan"])
                                                  if not looks_relevant(_text(t))], must_be_zero=False,
          note="data uji saja; biasanya ulasan sangat pendek yang dilabeli kat_lainnya, periksa manual")

    for key, df in (("uji", uji), ("latih", latih)):
        for name, ids in _label_problems(df).items():
            check(f"Label {key}: {name}", ids)
    lainnya_plus = uji[(uji["kat_lainnya"] == 1) & (uji[CATEGORY_COLUMNS].sum(axis=1) > 1)]
    check("Label uji: kat_lainnya bersama kategori lain", lainnya_plus["id"].tolist(), must_be_zero=False,
          note="hanya boleh untuk menu habis (Kamus_Kategori); periksa manual")

    def dist(series: pd.Series) -> dict:
        return {str(k): int(v) for k, v in series.value_counts().sort_index().items()}

    distributions = {}
    for key, df in (("uji", uji), ("latih_asli", latih_asli), ("latih_sintetis", latih_sintetis),
                    ("cadangan", cadangan)):
        if df.empty:
            continue
        words = df["teks_ulasan"].map(lambda t: len(_text(t).split()))
        distributions[key] = {
            "jumlah": len(df), "rating": dist(df["rating"]), "label_3kelas": dist(df["label_3kelas"]),
            "label": dist(df["label"]), "cabang": dist(df["cabang"]),
            "kata": {"rata_rata": round(float(words.mean()), 1), "median": float(words.median()),
                     "min": int(words.min()), "maks": int(words.max())},
        }
        if key == "uji":
            distributions[key]["kategori"] = {c: int(df[f"kat_{c}"].sum()) for c in CATEGORIES}
            if "konflik_rating" in df.columns:
                distributions[key]["konflik_rating"] = int(df["konflik_rating"].astype(bool).sum())

    failed = [c for c in checks if c["wajib_nol"] and c["jumlah"]]
    return {"checks": checks, "distributions": distributions, "lolos": not failed}


def _dist_line(d: dict) -> str:
    return ", ".join(f"{k}: {v}" for k, v in d.items())


def render_validation_report(result: dict, *, source: str, source_sha256: str) -> str:
    lines = ["# Validasi dataset klasifikasi survei", "",
             f"Dibuat: {datetime.now().astimezone().isoformat(timespec='seconds')} oleh `scripts/survey_dataset.py "
             f"validasi`. Sumber: `{source}` (sha256 `{source_sha256[:16]}…`, di luar repo karena berisi teks ulasan "
             "asli). Laporan ini hanya memuat id dan angka.", "",
             f"**Hasil: {'LOLOS' if result['lolos'] else 'GAGAL'}** (semua pemeriksaan wajib bernilai 0).", "",
             "## Pemeriksaan", "", "| Pemeriksaan | Jumlah | Wajib 0 | Catatan |", "| --- | --- | --- | --- |"]
    for c in result["checks"]:
        lines.append(f"| {c['nama']} | {c['jumlah']} | {'ya' if c['wajib_nol'] else 'tidak'} | {c['catatan']} |")
    flagged = [c for c in result["checks"] if c["jumlah"]]
    if flagged:
        lines += ["", "## Id yang perlu dicek", ""]
        for c in flagged:
            shown = c["id"][:MAX_IDS_IN_REPORT]
            more = f" (+{len(c['id']) - len(shown)} lagi)" if len(c["id"]) > len(shown) else ""
            lines.append(f"- {c['nama']}: {', '.join(f'`{i}`' for i in shown)}{more}")
    lines += ["", "## Distribusi", ""]
    for key, d in result["distributions"].items():
        lines += [f"### {key} ({d['jumlah']} baris)", "",
                  f"- Rating: {_dist_line(d['rating'])}",
                  f"- Sentimen 3 kelas: {_dist_line(d['label_3kelas'])}",
                  f"- Sentimen 2 kelas: {_dist_line(d['label'])}",
                  f"- Cabang: {_dist_line(d['cabang'])}",
                  f"- Panjang (kata): rata-rata {d['kata']['rata_rata']}, median {d['kata']['median']:g}, "
                  f"min {d['kata']['min']}, maks {d['kata']['maks']}"]
        if "kategori" in d:
            lines.append(f"- Kategori (1 ulasan bisa >1): {_dist_line(d['kategori'])}")
        if "konflik_rating" in d:
            lines.append(f"- Label sentimen tidak searah rating bintang (`konflik_rating`): {d['konflik_rating']}")
        lines.append("")
    return "\n".join(lines)


# --------------------------------------------------------------------------- kunci
def canonical_test_csv(uji: pd.DataFrame) -> bytes:
    """Bentuk tetap set uji untuk di-hash: kolom label + teks, urut id, UTF-8, akhir baris LF. File xlsx tidak
    di-hash langsung karena isinya berubah setiap disimpan ulang walau datanya sama."""
    out = uji[LOCKED_COLUMNS].copy()
    for column in CATEGORY_COLUMNS + ["rating"]:
        out[column] = out[column].astype(int)
    out = out.sort_values("id").reset_index(drop=True)
    return out.to_csv(index=False, lineterminator="\n").encode("utf-8")


# --------------------------------------------------------------------------- pemeriksaan dua pelabel
def choose_overlap(uji: pd.DataFrame, n: int = 50, seed: int = 42) -> list[str]:
    """Id data uji untuk dilabeli ulang oleh pelabel kedua: acak bertingkat menurut sentimen 3 kelas dan cabang."""
    return sorted(stratified_sample(uji, n, seed=seed, by=("label_3kelas", "cabang"))["id"].tolist())


def blank_label_sheet(uji: pd.DataFrame, ids: list[str]) -> pd.DataFrame:
    """Lembar pelabelan kosong: hanya id dan teks. Label pelabel pertama dan rating bintang sengaja tidak
    disertakan supaya label kedua benar-benar mandiri."""
    rows = uji.set_index("id").loc[ids, ["teks_ulasan"]].reset_index()
    for column in LABEL_COLUMNS + ["catatan"]:
        rows[column] = ""
    return rows[LABEL_SHEET_COLUMNS]


def _normalize_sheet(df: pd.DataFrame) -> pd.DataFrame:
    out = df.copy()
    out["id"] = out["id"].astype(str).str.strip()
    for column in ("label_3kelas", "label"):
        out[column] = out[column].fillna("").astype(str).str.strip().str.lower()
    for column in CATEGORY_COLUMNS:
        out[column] = pd.to_numeric(out[column], errors="coerce")
    return out


def label_sheet_problems(sheet: pd.DataFrame, expected_ids: list[str]) -> list[str]:
    """Isian yang belum lengkap atau di luar pilihan. Kosong = siap dihitung."""
    df = _normalize_sheet(sheet)
    problems = []
    missing = sorted(set(expected_ids) - set(df["id"]))
    extra = sorted(set(df["id"]) - set(expected_ids))
    if missing:
        problems.append(f"{len(missing)} id hilang dari lembar label: {', '.join(missing[:10])}")
    if extra:
        problems.append(f"{len(extra)} id tidak dikenal: {', '.join(extra[:10])}")
    bad3 = df.loc[~df["label_3kelas"].isin(SENTIMENTS_3), "id"].tolist()
    bad2 = df.loc[~df["label"].isin(SENTIMENTS_2), "id"].tolist()
    mismatch = df.loc[df["label_3kelas"].isin(SENTIMENTS_2) & (df["label"] != df["label_3kelas"]), "id"].tolist()
    badcat = df.loc[~df[CATEGORY_COLUMNS].isin([0, 1]).all(axis=1), "id"].tolist()
    nocat = df.loc[df[CATEGORY_COLUMNS].isin([0, 1]).all(axis=1) & (df[CATEGORY_COLUMNS].sum(axis=1) == 0), "id"].tolist()
    for message, ids in (("label_3kelas kosong/di luar positif, negatif, campuran", bad3),
                         ("label kosong/di luar positif, negatif", bad2),
                         ("label harus sama dengan label_3kelas bila bukan campuran", mismatch),
                         ("kat_* kosong atau bukan 0/1", badcat), ("tidak ada kategori yang bernilai 1", nocat)):
        if ids:
            problems.append(f"{message}: {', '.join(ids[:10])}" + (f" (+{len(ids) - 10})" if len(ids) > 10 else ""))
    return problems


def survey_agreement(second: pd.DataFrame, first: pd.DataFrame) -> dict:
    """Kappa per label antara pelabel kedua (`second`) dan label dataset (`first`) pada id yang sama."""
    a = _normalize_sheet(second).set_index("id")
    b = _normalize_sheet(first[["id"] + LABEL_COLUMNS]).set_index("id")
    common = sorted(set(a.index) & set(b.index))
    per_label, disagreements = {}, []
    for column in LABEL_COLUMNS:
        x, y = a.loc[common, column].tolist(), b.loc[common, column].tolist()
        kappa = cohen_kappa(x, y)
        per_label[column] = {"n": len(common), "sepakat": sum(p == q for p, q in zip(x, y)),
                             "kappa": None if kappa is None else round(kappa, 3), "interpretasi": interpret_kappa(kappa)}
        disagreements += [{"id": i, "label": column, "pelabel_kedua": p, "dataset": q}
                          for i, p, q in zip(common, x, y) if p != q]
    rows_equal = sum(all(a.at[i, c] == b.at[i, c] for c in LABEL_COLUMNS) for i in common)
    return {"n": len(common), "per_label": per_label, "baris_sama_persis": rows_equal, "beda": disagreements}


def render_agreement_report(result: dict, *, first: str, second: str, overlap_note: str) -> str:
    lines = ["# Pemeriksaan dua pelabel: dataset klasifikasi survei", "",
             f"Dibuat: {datetime.now().astimezone().isoformat(timespec='seconds')} oleh `scripts/survey_dataset.py "
             "kappa`. Laporan ini hanya memuat id dan angka.", "",
             f"- Pelabel pertama: {first} (label di dataset).",
             f"- Pelabel kedua: {second}, melabeli mandiri tanpa melihat label pertama maupun rating bintang.",
             f"- {overlap_note}",
             f"- Ulasan dibandingkan: {result['n']}; sama persis di semua label: {result['baris_sama_persis']}.", "",
             "| Label | Sepakat | Persen | Cohen's kappa | Interpretasi (Landis & Koch) |",
             "| --- | --- | --- | --- | --- |"]
    for column, r in result["per_label"].items():
        pct = f"{100 * r['sepakat'] / r['n']:.0f}%" if r["n"] else "-"
        kappa = "-" if r["kappa"] is None else f"{r['kappa']:.3f}".replace(".", ",")
        lines.append(f"| `{column}` | {r['sepakat']}/{r['n']} | {pct} | {kappa} | {r['interpretasi']} |")
    lines += ["", "Kappa tidak terdefinisi bila kedua pelabel hanya memakai satu nilai untuk label itu "
              "(misalnya kategori yang tidak muncul sama sekali di sampel).", ""]
    if result["beda"]:
        lines += ["## Perbedaan", "", "| Id | Label | Pelabel kedua | Dataset |", "| --- | --- | --- | --- |"]
        lines += [f"| `{d['id']}` | `{d['label']}` | {d['pelabel_kedua']} | {d['dataset']} |" for d in result["beda"]]
        lines += ["", "Perbedaan didiskusikan kedua pelabel. Bila label dataset diubah, set uji harus dikunci ulang "
                  "dan perubahannya dicatat di sheet Log_Perubahan."]
    return "\n".join(lines)


def overlap_manifest(ids: list[str], *, seed: int, source_sha256: str) -> dict:
    return {"jumlah": len(ids), "seed": seed, "strata": ["label_3kelas", "cabang"], "sumber_sha256": source_sha256,
            "dibuat": datetime.now().astimezone().isoformat(timespec="seconds"), "id": ids}
