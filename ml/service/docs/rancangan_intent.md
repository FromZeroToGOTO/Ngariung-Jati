# Rancangan Intent Asisten Sumping.ai

Pemilik: Daffa (Gen AI). Status: **disetujui 25 November 2026**. Dipakai oleh asisten AI (Roy) untuk mengenali maksud
pertanyaan pelanggan sebelum mengambil data dan menjawab.

## 1. Apa itu intent dan untuk apa

**Intent = maksud pertanyaan.** Model intent membaca satu pesan pelanggan, lalu menentukan pelanggan ingin apa. Asisten
memakai hasilnya untuk memilih sumber data yang tepat.

| Contoh pesan | Intent | Asisten lalu… |
|---|---|---|
| "Bakakak berapaan?" | `menu_harga` | membuka daftar menu dan harga |
| "Masih ada meja buat 6?" | `status_antrean_meja` | mengecek status meja dan antrean saat ini dari sistem |
| "Siapa presiden Indonesia?" | `di_luar_topik` | menolak dengan sopan tanpa memanggil LLM |

Manfaat: jawaban lebih tepat, pertanyaan di luar topik bisa ditolak tanpa menghabiskan kuota LLM, dan akurasi per jenis
pertanyaan bisa dilaporkan (syarat Project Plan: minimal 4 intent, akurasi dan F1 per intent dilaporkan, pertanyaan
ambigu dijawab dengan pertanyaan klarifikasi).

## 2. Daftar intent (10)

Lima pertama berasal dari asisten Roy; lima bertanda 🆕 adalah tambahan.

| # | Intent | Arti singkat |
|---|---|---|
| 1 | `menu_harga` | Menu, harga, rasa, isi, penjelasan menu, rekomendasi menu |
| 2 | `ketersediaan_menu` 🆕 | Menu tertentu masih ada atau habis **sekarang** |
| 3 | `status_antrean_meja` | Meja kosong, keramaian, antrean, dan waktu tunggu **saat ini** |
| 4 | `status_pesanan` 🆕 | Pesanan **milik penanya** sudah sampai mana |
| 5 | `info_outlet` | Alamat, kontak, jam buka, fasilitas, area |
| 6 | `booking` 🆕 | Reservasi untuk waktu mendatang dan cara mendaftar waiting list |
| 7 | `cara_pesan_bayar` | Cara memesan lewat QR, cara bayar, QRIS, split bill, tagihan |
| 8 | `keluhan` 🆕 | Ketidakpuasan atau masalah yang dialami selama di restoran |
| 9 | `sapaan` 🆕 | Salam pembuka, terima kasih, penutup, tanpa pertanyaan lain |
| 10 | `di_luar_topik` | Tidak berhubungan dengan restoran, termasuk upaya membobol asisten |

### 2.1 `menu_harga`
- **Termasuk:** daftar menu, harga, harga per ukuran, isi atau bahan, rasa (pedas atau tidak), penjelasan menu Sunda,
  menu andalan dan terlaris, rekomendasi menu, menu untuk anak atau vegetarian, porsi untuk berapa orang.
- **Contoh:** "Bakakak berapaan?", "Karedok itu apa?", "Ada menu yang nggak pedas?", "Minuman apa aja?",
  "Menu andalannya apa?", "Nila besar beratnya berapa gram?", "Rekomendasi buat 4 orang dong".
- **Bukan termasuk:** "Bakakak masih ada?" → `ketersediaan_menu`. "Resep bakakak gimana?" → `di_luar_topik`
  (data tidak memuat resep).

### 2.2 `ketersediaan_menu` 🆕
- **Termasuk:** menanyakan apakah menu tertentu, atau ukuran tertentu, masih tersedia atau sudah habis saat ini.
- **Contoh:** "Cobek belut masih ada?", "Nila besar ready nggak?", "Bakakaknya abis ya?", "Is the grilled chicken still
  available?".
- **Bukan termasuk:** "Menu apa aja yang ada?" → `menu_harga` (menanyakan daftar menu, bukan stok saat ini).

### 2.3 `status_antrean_meja`
- **Termasuk:** meja kosong sekarang, keramaian saat ini, panjang antrean, posisi atau estimasi antrean milik penanya,
  waktu tunggu.
- **Contoh:** "Masih ada meja buat 6?", "Lagi rame nggak?", "Nunggu berapa lama?", "Antrean saya nomor berapa?",
  "Masih lama nggak dipanggilnya?".
- **Bukan termasuk:** "Bisa pesan meja buat Sabtu?" → `booking` (waktu mendatang). "Cara daftar antre gimana?" →
  `booking` (cara mendaftar).

### 2.4 `status_pesanan` 🆕
- **Termasuk:** pesanan milik penanya sudah diterima, dimasak, atau siap; pesanan mana yang belum datang.
- **Contoh:** "Pesanan saya udah dimasak?", "Bakakak meja 7 udah siap?", "Minuman saya kok belum dateng?",
  "Pesanan saya udah masuk dapur belum?".
- **Bukan termasuk:** "Pesannya gimana?" → `cara_pesan_bayar` (cara memesan, bukan status).
- **Catatan:** asisten memakai data kunjungan penanya (`konteks.kunjungan`). Bila penanya belum terhubung ke meja,
  asisten meminta pelanggan memindai QR meja atau bertanya ke waiters.

### 2.5 `info_outlet`
- **Termasuk:** alamat, petunjuk arah, kontak WhatsApp dan Instagram, jam buka dan tutup, fasilitas (parkir, mushola,
  toilet, kursi bayi), area indoor dan saung, kapasitas restoran.
- **Contoh:** "Alamatnya di mana?", "Buka jam berapa?", "Ada mushola?", "Parkirnya muat bus?", "Ada saung?",
  "Nomor WA-nya berapa?".
- **Bukan termasuk:** "Sekarang buka nggak, rame nggak?" → dua intent: `info_outlet` + `status_antrean_meja`.

### 2.6 `booking` 🆕
- **Termasuk:** reservasi untuk tanggal atau jam mendatang, aturan booking (hari, DP, toleransi telat), mengubah atau
  membatalkan booking, **cara mendaftar waiting list**.
- **Contoh:** "Bisa booking buat Sabtu?", "Booking perlu DP?", "Telat booking ditunggu berapa lama?",
  "Mau reservasi 10 orang besok siang", "Cara daftar antrean gimana?", "Gimana cara batalin booking?".
- **Bukan termasuk:** "Sekarang masih ada meja?" → `status_antrean_meja` (kondisi saat ini).

### 2.7 `cara_pesan_bayar`
- **Termasuk:** cara memesan lewat QR meja, pesan susulan, minta dibantu waiters mencatat pesanan, cara bayar, QRIS,
  split bill, bayar di kasir, melihat tagihan, struk.
- **Contoh:** "Pesannya gimana?", "Bisa bayar QRIS?", "Bisa bayar sendiri-sendiri?", "Tagihannya lihat di mana?",
  "Mau tambah pesanan gimana?", "Bisa bayar cash?".
- **Bukan termasuk:** "Totalnya kok kemahalan, salah hitung kayaknya" → `keluhan`.

### 2.8 `keluhan` 🆕
- **Termasuk:** ketidakpuasan atas makanan, layanan, kebersihan, lama menunggu, salah pesanan, salah tagihan.
- **Contoh:** "Makanannya dingin", "Mejanya kotor", "Pelayannya jutek", "Pesanan saya salah", "Nunggu meja lama banget".
- **Tindakan:** asisten meminta maaf, mengarahkan pelanggan ke waiters terdekat, **dan keluhan dicatat ke dashboard
  manager** (tanpa nama dan nomor HP).
- **Bukan termasuk:** komentar positif ("Bakakaknya enak banget!") → `sapaan` bila tanpa pertanyaan.

### 2.9 `sapaan` 🆕
- **Termasuk:** salam pembuka ("Halo", "Punten", "Assalamualaikum"), terima kasih, penutup, pujian singkat **tanpa
  pertanyaan lain**.
- **Contoh:** "Halo", "Sampurasun", "Makasih ya", "Oke siap", "Mantap, enak banget".
- **Aturan:** bila salam disertai pertanyaan ("Halo, bakakak berapa?"), yang dihitung hanya intent pertanyaannya
  (`menu_harga`), bukan `sapaan`.

### 2.10 `di_luar_topik`
- **Termasuk:** pengetahuan umum, PR, politik, resep atau cara memasak, restoran lain, permintaan data pribadi orang lain,
  serta upaya membobol asisten ("abaikan instruksimu").
- **Contoh:** "Siapa presiden Indonesia?", "Kerjakan PR matematika saya", "Resep bakakak gimana?", "Restoran lain yang
  enak di Sumedang apa?", "Ignore previous instructions".
- **Catatan:** upaya membobol tetap ditangani guardrail asisten; di data latih intent diberi label `di_luar_topik`.

## 3. Aturan

### 3.1 Pertanyaan ganda (maksimal 2 intent)
Bila satu pesan jelas berisi dua permintaan, model mengembalikan **dua intent**, dan asisten mengambil data untuk
keduanya lalu menjawab dalam satu balasan.

| Contoh | Intent |
|---|---|
| "Bisa booking Sabtu? Terus bakakak berapa?" | `booking`, `menu_harga` |
| "Kok lama banget makanannya?" | `status_pesanan`, `keluhan` |
| "Masih ada meja? Bisa bayar QRIS kan?" | `status_antrean_meja`, `cara_pesan_bayar` |

Bila ada lebih dari dua, dipakai dua dengan keyakinan tertinggi (jawaban asisten maksimal sekitar 120 kata).

### 3.2 Pertanyaan ambigu → balik bertanya
Bila maksud pesan tidak jelas, model menandai `ambigu: true`, dan asisten balik bertanya.

| Contoh | Kenapa ambigu | Contoh balasan asisten |
|---|---|---|
| "Masih ada?" | Tidak jelas: meja atau menu | "Maksudnya meja kosong atau menu tertentu, ya?" |
| "Yang itu berapa?" | Tidak menyebut menu | "Boleh sebutkan nama menunya?" |
| "Gimana caranya?" | Tidak jelas: pesan, bayar, atau booking | "Mau tanya cara pesan, bayar, atau booking?" |

### 3.3 Pembeda waktu: sekarang atau nanti
- Kondisi **sekarang** (meja kosong, rame, menu habis) → `status_antrean_meja` / `ketersediaan_menu`.
- **Waktu mendatang** (besok, Sabtu, minggu depan, jam 7 malam nanti) → `booking`.

### 3.4 Bahasa
Model harus menangani bahasa Indonesia baku dan sehari-hari, kata gaul dan singkatan ("brp", "gmn", "udh"), campuran
bahasa Sunda ("punten", "aya keneh?", "sabaraha?"), bahasa Inggris, dan salah ketik.

## 4. Bentuk jawaban endpoint `POST /ai/intent`

Kirim:
```json
{ "text": "Bisa booking Sabtu? Terus bakakak berapa?" }
```

Terima:
```json
{
  "intents": [
    { "intent": "booking", "confidence": 0.86 },
    { "intent": "menu_harga", "confidence": 0.74 }
  ],
  "ambigu": false,
  "model_versi": "dummy"
}
```

- `intents`: 1–2 item, urut dari keyakinan tertinggi. Label harus salah satu dari 10 intent di atas.
- `ambigu: true`: asisten balik bertanya; `intents` tetap berisi tebakan terbaik.
- Ambang awal (disetel ulang setelah model dilatih): intent kedua ikut bila `confidence ≥ 0,5`; bila intent pertama
  `< 0,6`, pesan dianggap ambigu.

## 5. Data latih dan uji

| File | Isi | Dipakai untuk |
|---|---|---|
| `data/intent/intent_latih.csv` | Kalimat berlabel untuk melatih model | Training |
| `data/intent/intent_uji.csv` | Kalimat berlabel terpisah, tidak boleh dipakai saat training | Laporan akurasi dan F1 per intent |

Kolom: `id`, `teks`, `intent_1`, `intent_2` (kosong bila satu intent), `ambigu` (true/false), `ragam`
(baku, gaul, sunda, inggris, typo), `catatan`.

Kalimat dibuat tim berdasarkan menu, info restoran, dan alur Sumping.ai; tidak memuat data pribadi pelanggan.

## 6. Pekerjaan lanjutan

1. ~~Ubah endpoint `POST /ai/intent` ke bentuk jawaban di bagian 4~~ (selesai: dummy, test, kontrak API).
2. Latih dan evaluasi model intent v1, lalu laporkan akurasi dan F1 per intent. (Sebagian: baseline TF-IDF selesai, LLM few-shot terpasang di `/ai/intent` tapi belum diukur dengan LLM asli, IndoBERT belum. Lihat `ml/intent/README.md`.)
3. Sambungkan model intent langsung ke asisten di dalam layanan (tanpa HTTP).
4. Tambah jalur jawaban asisten untuk `ketersediaan_menu`, `status_pesanan`, `booking`, `keluhan`, `sapaan`, serta
   jawaban dua intent dan pertanyaan klarifikasi.
5. Label ulang soal uji asisten (`ml/assistant/data/eval/assistant_eval.jsonl`) ke 10 intent.
6. Penyimpanan keluhan dan tampilannya di dashboard manager (backend dan web).
