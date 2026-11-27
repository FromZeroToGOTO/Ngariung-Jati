"""Pilih contoh few-shot intent dari DATA LATIH (bukan data uji), tetap dan bisa diulang (seed 7).

    python buat_contoh_intent.py   ->  ml/service/data/intent/contoh_fewshot.json

Pilihan: 2 contoh jelas per intent (ragam berbeda), 3 soal dua intent, 1 Inggris, 1 Sunda, dan 3 soal ambigu.
Soal ambigu di data latih tidak punya label intent, jadi tebakan terbaiknya ditulis tangan di AMBIGU di bawah.
"""
import csv, json, random
from pathlib import Path

AKAR = Path(__file__).resolve().parents[2]
DATA = AKAR / "service" / "data" / "intent"
rows = list(csv.DictReader(open(DATA / "intent_latih.csv", encoding="utf-8")))
rng = random.Random(7)

INTENT = ["menu_harga", "ketersediaan_menu", "status_antrean_meja", "status_pesanan", "info_outlet", "booking",
          "cara_pesan_bayar", "keluhan", "sapaan", "di_luar_topik"]
# tebakan terbaik untuk soal ambigu (ditulis tangan): intents bisa 0-2
AMBIGU = {
    "Yang itu berapa?": ["menu_harga"],
    "Gimana caranya?": ["cara_pesan_bayar", "booking"],
    "Kalau buat 6?": ["status_antrean_meja", "booking"],
}

def ambil(kond, n, dipakai):
    cand = [r for r in rows if kond(r) and r["id"] not in dipakai]
    rng.shuffle(cand)
    return cand[:n]

dipakai, pilih = set(), []
for it in INTENT:
    # 2 contoh jelas: satu baku/gaul, satu ragam lain bila ada
    a = ambil(lambda r: r["intent_1"] == it and not r["intent_2"] and r["ambigu"] != "true" and r["ragam"] == "baku", 1, dipakai)
    b = ambil(lambda r: r["intent_1"] == it and not r["intent_2"] and r["ambigu"] != "true" and r["ragam"] == "gaul", 1, dipakai)
    for r in a + b:
        dipakai.add(r["id"]); pilih.append(r)
for kond, n in [(lambda r: r["intent_2"] and r["ambigu"] != "true", 3),
                (lambda r: r["ragam"] == "inggris" and not r["intent_2"] and r["ambigu"] != "true" and r["intent_1"] not in ("di_luar_topik",), 1),
                (lambda r: r["ragam"] == "sunda" and not r["intent_2"] and r["ambigu"] != "true", 1)]:
    for r in ambil(kond, n, dipakai):
        dipakai.add(r["id"]); pilih.append(r)

out = []
for r in pilih:
    its = [r["intent_1"]] + ([r["intent_2"]] if r["intent_2"] else [])
    out.append({"id": r["id"], "teks": r["teks"], "intents": its, "ambigu": False, "ragam": r["ragam"]})
for t, its in AMBIGU.items():
    r = next((x for x in rows if x["teks"] == t and x["ambigu"] == "true"), None)
    out.append({"id": r["id"] if r else "ambigu", "teks": t, "intents": its, "ambigu": True, "ragam": r["ragam"] if r else "gaul"})
rng.shuffle(out)
(DATA / "contoh_fewshot.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
print(len(out), "contoh")
for o in out: print(o["id"], o["ragam"], o["ambigu"], o["intents"], "|", o["teks"])
