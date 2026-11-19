"""Buat DATA DEMO SINTETIS untuk menguji pipeline ulasan sebelum ulasan asli tersedia.

    python scripts/make_demo_reviews.py                     # -> data/reviews/demo/raw/demo_sintetis.csv
    python scripts/make_demo_reviews.py --simulate-labels   # isi label_roy/label_daffa demo dengan label simulasi

PENTING: ini BUKAN ulasan Google Maps dan tidak boleh dipakai sebagai data latih/uji sungguhan atau
dikutip di laporan. Semua baris bertanda metode=sintetis_demo dan hanya ditulis ke data/reviews/demo/.
Data ini sengaja memuat duplikat, ulasan kosong, dan pola identitas agar tiap langkah pembersihan teruji.
"""

import argparse
import csv
import random
import sys
from datetime import date

import pandas as pd

import _bootstrap  # noqa: F401

from sumping_ai.config import get_settings
from sumping_ai.reviews.gmaps_parser import OUTPUT_COLUMNS
from sumping_ai.reviews.sampling import CATEGORY_COLUMNS
from sumping_ai.reviews.weak_labels import CATEGORIES, categories_by_rules

POS = {
    "rasa": ["bakakaknya enak banget, bumbunya meresap", "nila bakarnya segar dan gurih", "sambalnya mantap, pedasnya pas",
             "karedoknya segar, bumbu kacangnya juara", "cobek belutnya lezat sekali", "porsinya besar dan rasanya nikmat",
             "nasi tutug oncomnya wangi dan gurih", "makanannya enak semua, tidak ada yang gagal"],
    "waktu_tunggu": ["pesanan datang cepat padahal ramai", "tidak perlu nunggu lama untuk dapat meja",
                     "antreannya tertib dan cepat dipanggil", "makanan keluar cepat, kurang dari 20 menit"],
    "pelayanan": ["pelayannya ramah dan sigap", "stafnya sopan dan cepat tanggap", "kasirnya ramah, dilayani dengan baik",
                  "waiters-nya membantu memilihkan menu"],
    "kebersihan": ["tempatnya bersih dan nyaman", "toiletnya bersih dan wangi", "meja langsung dibersihkan, tidak lengket",
                   "musholanya bersih"],
    "lainnya": ["parkirannya luas", "suasana saungnya adem dan asri", "harganya sepadan dengan porsinya",
                "cocok untuk rombongan keluarga", "lokasinya mudah dicari"],
}
NEG = {
    "rasa": ["ayamnya agak alot dan kurang bumbu", "ikannya terasa amis", "sambalnya hambar, kurang pedas",
             "nasinya dingin waktu disajikan", "karedoknya terlalu asin", "rasa makanannya biasa saja untuk harga segitu"],
    "waktu_tunggu": ["nunggu meja hampir dua jam", "pesanan baru datang setelah satu jam", "antreannya panjang dan tidak jelas",
                     "lama banget nunggu makanan keluar", "waiting list sampai 40 nomor, akhirnya pulang"],
    "pelayanan": ["pelayannya jutek dan cuek", "pesanan salah dan harus diulang", "susah banget manggil waiters",
                  "stafnya kewalahan, pesanan saya lupa dicatat", "kasirnya kurang ramah"],
    "kebersihan": ["mejanya masih kotor dan lengket", "toiletnya bau dan kurang terawat", "banyak lalat di area saung",
                   "lantainya licin dan kotor"],
    "lainnya": ["parkirnya penuh dan sempit", "harganya terlalu mahal", "tempatnya panas kalau siang",
                "akses jalannya macet saat libur"],
}
EN_POS = ["The grilled chicken was delicious and the sambal was great", "Tasty Sundanese food, friendly staff and a clean place",
          "Fresh tilapia, quick service, really worth the price", "Nice cozy huts, the food came out fast"]
EN_NEG = ["We had to wait almost two hours for a table", "The food was bland and the staff were slow",
          "Tables were dirty and the service was rude", "Too long a queue and the fish tasted off"]
SU_POS = ["Raos pisan bakakakna, hatur nuhun", "Sambelna ngeunah pisan, tempatna sae", "Tuangeunna raos, pelayanna bageur pisan"]
SU_NEG = ["Lami pisan nungguanna, teu raos antrena", "Tempatna kotor, pelayanna teu bageur"]
OPEN_POS = ["Mantap!", "Recommended banget.", "Puas makan di sini.", "Selalu jadi langganan.", "Top.", ""]
OPEN_NEG = ["Kecewa.", "Kurang puas.", "Sayang sekali.", "Mohon diperbaiki.", ""]
NEUTRAL_JOIN = ["tapi", "cuma", "sayangnya", "hanya saja"]
IDENTITY = ["Dilayani Pak Asep, orangnya ramah banget.", "Info reservasi bisa WA saya 0812-3456-7890 ya.",
            "Lihat fotonya di ig @kulinersumedang_id.", "Terima kasih Teh Rina yang sudah bantu pilih menu.",
            "Kirim keluhan ke email tamu.kecewa@example.com tidak dibalas.", "Kang Dadang parkirnya sigap, mantap."]
IRRELEVANT = ["Jalan ke Sumedang lewat tol sekarang lancar.", "Sinyal HP di daerah sini susah.", "Lewat sini waktu mudik.",
              "Dekat dengan SPBU.", "Titik kumpul sebelum ke Bandung."]
EMOJI_ONLY = ["👍👍👍", "😍😍", "🔥🔥🔥🔥", "⭐⭐⭐⭐⭐", "👌"]
RATING_WEIGHTS = [(5, 0.42), (4, 0.24), (3, 0.13), (2, 0.11), (1, 0.10)]


def month_back(today: date, months: int) -> str:
    total = today.year * 12 + today.month - 1 - months
    return f"{total // 12:04d}-{total % 12 + 1:02d}"


def compose(rating: int, rng: random.Random) -> tuple[str, str]:
    """Kembalikan (teks, bahasa)."""
    roll = rng.random()
    positive = rating >= 4
    if roll < 0.08:
        return rng.choice(EN_POS if positive else EN_NEG) + rng.choice([".", "!", ""]), "en"
    if roll < 0.13:
        return rng.choice(SU_POS if positive else SU_NEG) + ".", "su"
    cats = rng.sample(CATEGORIES, k=rng.choice([1, 2, 2, 3]))
    if rating == 3:
        good, bad = rng.choice(POS[cats[0]]), rng.choice(NEG[cats[-1] if len(cats) > 1 else rng.choice(CATEGORIES)])
        return f"{good.capitalize()}, {rng.choice(NEUTRAL_JOIN)} {bad}.", "id"
    bank, opening = (POS, rng.choice(OPEN_POS)) if positive else (NEG, rng.choice(OPEN_NEG))
    parts = [rng.choice(bank[c]) for c in cats]
    body = (", ".join(parts[:-1]) + " dan " + parts[-1]) if len(parts) > 1 else parts[0]
    text = f"{opening} {body.capitalize()}.".strip()
    if roll > 0.93:
        text += " " + rng.choice(EN_POS if positive else EN_NEG) + "."
        return text, "campuran"
    return text, "id"


def generate(n: int, seed: int) -> list[dict]:
    rng = random.Random(seed)
    today = date.today()
    ratings, weights = zip(*RATING_WEIGHTS)
    rows = []

    def add(text: str, rating: int, lang: str = "", note: str = "") -> None:
        months = rng.randint(0, 14)
        rows.append({"review_id": f"demo-{len(rows) + 1:05d}", "cabang": rng.choice(["cabang2"] * 4 + ["cabang1"]),
                     "tanggal_ulasan": month_back(today, months), "rating": rating, "teks_ulasan": text, "bahasa": lang,
                     "ada_balasan_pemilik": rng.random() < 0.3, "catatan_pengumpul": note,
                     "tanggal_relatif": f"{months} bulan lalu" if months else "seminggu lalu",
                     "metode": "sintetis_demo", "waktu_pengambilan": today.isoformat()})

    for _ in range(n):
        rating = rng.choices(ratings, weights)[0]
        text, lang = compose(rating, rng)
        add(text, rating, lang if rng.random() < 0.5 else "")
    for row in rng.sample(rows[:], 18):  # duplikat persis
        add(row["teks_ulasan"], row["rating"], row["bahasa"], "duplikat persis (uji)")
    for row in rng.sample([r for r in rows if len(r["teks_ulasan"]) > 45], 10):  # duplikat mirip
        add(row["teks_ulasan"].rstrip(".") + "!!", row["rating"], row["bahasa"], "duplikat mirip (uji)")
    for _ in range(14):  # hanya rating, tanpa teks
        add("", rng.choices(ratings, weights)[0], "", "tanpa teks (uji)")
    for text in EMOJI_ONLY:
        add(text, 5, "", "hanya emoji (uji)")
    for text in IDENTITY:
        add(text, rng.choice([4, 5, 2]), "id", "memuat identitas (uji)")
    for text in IRRELEVANT:
        add(text, rng.choice([3, 4, 5]), "id", "tidak relevan (uji)")
    rng.shuffle(rows)
    return rows


def simulate_labels(demo_dir, seed: int) -> None:
    """Isi kolom label file pelabelan demo dengan label simulasi (aturan + derau), untuk menguji kappa dan kunci."""
    clean = pd.read_csv(demo_dir / "processed" / "reviews_clean.csv", keep_default_na=False, encoding="utf-8-sig")
    rating = dict(zip(clean["review_id"], clean["rating"].astype(int)))
    for name, noise, offset in (("label_roy.csv", 0.04, 1), ("label_daffa.csv", 0.10, 2)):
        path = demo_dir / "labeling" / name
        df = pd.read_csv(path, dtype=str, keep_default_na=False, encoding="utf-8-sig")
        rng = random.Random(seed + offset)
        for i, row in df.iterrows():
            stars = rating[row["review_id"]]
            sentiment = "negatif" if stars <= 2 else ("netral" if stars == 3 else "positif")
            if rng.random() < noise:
                sentiment = rng.choice(["positif", "netral", "negatif"])
            cats = set(categories_by_rules(row["teks_ulasan"]))
            for column, cat in zip(CATEGORY_COLUMNS, CATEGORIES):
                value = cat in cats
                if rng.random() < noise:
                    value = not value
                df.at[i, column] = "1" if value else "0"
            if not any(df.at[i, c] == "1" for c in CATEGORY_COLUMNS):
                df.at[i, "kat_lainnya"] = "1"
            df.at[i, "sentimen"] = sentiment
            df.at[i, "catatan"] = "label simulasi (demo)"
        df.to_csv(path, index=False, encoding="utf-8-sig")
        print(f"Label simulasi diisi: {path}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--n", type=int, default=520, help="jumlah ulasan dasar sebelum sisipan uji")
    parser.add_argument("--seed", type=int, default=7)
    parser.add_argument("--simulate-labels", action="store_true")
    args = parser.parse_args()
    demo_dir = get_settings().reviews_dir / "demo"

    if args.simulate_labels:
        simulate_labels(demo_dir, args.seed)
        return 0
    out = demo_dir / "raw" / "demo_sintetis.csv"
    out.parent.mkdir(parents=True, exist_ok=True)
    rows = generate(args.n, args.seed)
    with open(out, "w", encoding="utf-8-sig", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=OUTPUT_COLUMNS)
        writer.writeheader()
        writer.writerows(rows)
    print(f"{len(rows)} baris demo sintetis -> {out}")
    print("Lanjut: python scripts/process_reviews.py --demo")
    return 0


if __name__ == "__main__":
    sys.exit(main())
