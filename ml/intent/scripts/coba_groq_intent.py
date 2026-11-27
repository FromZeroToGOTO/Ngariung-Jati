"""Uji nyata intent: jalankan kode produksi (ml/service/app/intent_llm.py) dengan LLM sungguhan pada data uji.

Dijalankan dari folder ml/service dengan venv layanan, setelah ml/service/.env berisi LLM_PROVIDER=groq,
GROQ_API_KEY, GROQ_MODEL, dan LLM_RPM (lihat .env.example). Tanpa library tambahan.

    python ..\\intent\\scripts\\coba_groq_intent.py            # 113 soal data uji
    python ..\\intent\\scripts\\coba_groq_intent.py --coba 20  # 20 soal pertama saja

Jawaban LLM disimpan di cache disk klien, jadi mengulang soal yang sama tidak memakai kuota lagi. Berhenti otomatis
setelah 5 kegagalan beruntun (mis. kuota habis); jalankan lagi nanti, soal yang sudah terjawab diambil dari cache.
Hasil: ml/intent/reports/hasil_llm_intent.json dan prediksi_llm_intent.csv.
"""
from __future__ import annotations

import argparse
import csv
import json
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

from dotenv import load_dotenv

AKAR = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(AKAR / "service"))
load_dotenv(AKAR / "service" / ".env")

from app import intent_llm  # noqa: E402

DATA = AKAR / "service" / "data" / "intent"
LAPORAN = AKAR / "intent" / "reports"
INTENT = sorted(intent_llm.INTENT_SAH)


def himpunan(r):
    return {r["intent_1"], r["intent_2"]} - {""}


def f1_per_kelas(gold, pred):
    out = {}
    for k in INTENT:
        tp = sum(1 for g, p in zip(gold, pred) if g == k and p == k)
        fp = sum(1 for g, p in zip(gold, pred) if g != k and p == k)
        fn = sum(1 for g, p in zip(gold, pred) if g == k and p != k)
        pr = tp / (tp + fp) if tp + fp else 0.0
        rc = tp / (tp + fn) if tp + fn else 0.0
        out[k] = {"precision": round(pr, 3), "recall": round(rc, 3),
                  "f1": round(2 * pr * rc / (pr + rc), 3) if pr + rc else 0.0, "n": tp + fn}
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--coba", type=int, default=0, help="hanya N soal pertama")
    a = ap.parse_args()
    if not intent_llm.mode_llm_aktif():
        sys.exit("LLM_PROVIDER masih mock. Isi ml/service/.env (lihat .env.example) lalu jalankan lagi.")
    uji = list(csv.DictReader(open(DATA / "intent_uji.csv", encoding="utf-8")))
    if a.coba:
        uji = uji[: a.coba]
    klien = intent_llm.klien_llm()
    hasil, gagal, beruntun, t0 = [], [], 0, time.time()
    for n, r in enumerate(uji, 1):
        try:
            its, amb, versi = intent_llm.klasifikasi_llm(klien, r["teks"])
            hasil.append((r, its, amb))
            beruntun = 0
        except Exception as e:  # noqa: BLE001
            gagal.append((r["id"], str(e)[:120]))
            beruntun += 1
            if beruntun >= 5:
                print("\nBerhenti: 5 kegagalan beruntun (kemungkinan kuota habis). Jalankan lagi nanti.")
                break
        if n % 10 == 0:
            print(f"  {n}/{len(uji)} ({time.time() - t0:.0f} dtk)", flush=True)
    print(f"\nTerjawab {len(hasil)} dari {len(uji)}; gagal {len(gagal)}")
    if not hasil:
        return

    jelas = [(r, its, amb) for r, its, amb in hasil if r["ambigu"] != "true" and r["intent_1"]]
    gold = [r["intent_1"] for r, _, _ in jelas]
    pred = [its[0][0] for _, its, _ in jelas]
    acc = sum(g == p for g, p in zip(gold, pred)) / len(jelas)
    per = f1_per_kelas(gold, pred)
    macro = sum(v["f1"] for v in per.values()) / len(per)
    print(f"\nSoal jelas ({len(jelas)}): akurasi intent utama = {acc:.3f}, macro-F1 = {macro:.3f}")
    for k, v in per.items():
        print(f"  {k:22s} P={v['precision']:.2f} R={v['recall']:.2f} F1={v['f1']:.2f} (n={v['n']})")

    # himpunan intent (semua soal jelas, lalu soal dua intent saja)
    def cocok(r, its):
        return {i for i, _ in its} == himpunan(r)
    sm_semua = sum(cocok(r, its) for r, its, _ in jelas) / len(jelas)
    ganda = [(r, its) for r, its, _ in jelas if r["intent_2"]]
    sm_ganda = sum(cocok(r, its) for r, its in ganda) / len(ganda) if ganda else float("nan")
    sm_tunggal = [cocok(r, its) for r, its, _ in jelas if not r["intent_2"]]
    print(f"Kecocokan himpunan intent: semua={sm_semua:.3f}; dua-intent={sm_ganda:.3f} (n={len(ganda)}); "
          f"satu-intent={sum(sm_tunggal) / len(sm_tunggal):.3f}")

    # ambigu
    tp = sum(1 for r, _, amb in hasil if amb and r["ambigu"] == "true")
    fp = sum(1 for r, _, amb in hasil if amb and r["ambigu"] != "true")
    fn = sum(1 for r, _, amb in hasil if not amb and r["ambigu"] == "true")
    pr = tp / (tp + fp) if tp + fp else 0.0
    rc = tp / (tp + fn) if tp + fn else 0.0
    print(f"Deteksi ambigu: precision={pr:.2f} recall={rc:.2f} (tp={tp}, fp={fp}, fn={fn})")

    # per ragam bahasa
    per_ragam = defaultdict(list)
    for r, its, _ in jelas:
        per_ragam[r["ragam"]].append(its[0][0] == r["intent_1"])
    print("Akurasi per ragam: " + ", ".join(f"{k}={sum(v) / len(v):.2f} (n={len(v)})" for k, v in per_ragam.items()))

    salah = [(r["id"], r["teks"], r["intent_1"] + ("+" + r["intent_2"] if r["intent_2"] else ""),
              "+".join(i for i, _ in its)) for r, its, _ in jelas if not cocok(r, its)]
    print(f"\nSoal yang himpunan intent-nya meleset ({len(salah)}):")
    for s in salah:
        print(f"  {s[0]} | {s[1]} | seharusnya {s[2]} | LLM {s[3]}")

    LAPORAN.mkdir(parents=True, exist_ok=True)
    (LAPORAN / "hasil_llm_intent.json").write_text(json.dumps({
        "versi_prompt": intent_llm.VERSI_PROMPT, "n_uji": len(uji), "n_terjawab": len(hasil), "n_gagal": len(gagal),
        "akurasi_intent_utama": round(acc, 3), "macro_f1": round(macro, 3), "per_intent": per,
        "kecocokan_himpunan": {"semua": round(sm_semua, 3), "dua_intent": round(sm_ganda, 3) if ganda else None},
        "ambigu": {"precision": round(pr, 3), "recall": round(rc, 3)},
        "akurasi_per_ragam": {k: round(sum(v) / len(v), 3) for k, v in per_ragam.items()},
        "gagal": gagal}, ensure_ascii=False, indent=1), encoding="utf-8")
    with open(LAPORAN / "prediksi_llm_intent.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["id", "teks", "gold", "ambigu_gold", "prediksi", "ambigu_prediksi"])
        for r, its, amb in hasil:
            w.writerow([r["id"], r["teks"], "+".join(sorted(himpunan(r))), r["ambigu"],
                        "+".join(i for i, _ in its), amb])
    print(f"\nTersimpan di {LAPORAN}")


if __name__ == "__main__":
    main()
