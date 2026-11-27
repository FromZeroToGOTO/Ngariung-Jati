# Rancangan Analisis Survei Sumping.ai

Pemilik: Daffa (Gen AI). Status: **disetujui 25 November 2026**. Endpoint: `POST /ai/survey/analyze`
(kontrak: `docs/kontrak-api.md`, bagian AI #4). Hasilnya disimpan backend di tabel `surveys` lalu dipakai ringkasan
mingguan Roy (`POST /ai/survey/summary`).

## 1. Apa yang dianalisis

Model membaca **teks komentar** survei, lalu menentukan dua hal:

1. **Sentimen**: nada keseluruhan komentar.
2. **Kategori**: topik apa saja yang dibahas komentar.

| Contoh komentar | Sentimen | Kategori |
|---|---|---|
| "Bakakaknya enak banget, sambelnya juara" | `positif` | `rasa_makanan` |
| "Nunggu makanan hampir sejam, pelayannya cuek" | `negatif` | `waktu_tunggu`, `pelayanan` |
| "Enak tapi nunggunya lama" | `campuran` | `rasa_makanan`, `waktu_tunggu` |
| "Mantap!" | `positif` | `lainnya` |

## 2. Aturan utama

- **Bintang tidak dipakai untuk menentukan sentimen.** Bintang hanya rating. Alasannya: bintang 3 sering berisi
  keluhan jelas, dan bintang 5 kadang berisi saran. Nilai bintang tetap dikirim backend sebagai konteks, tetapi hasil
  model hanya bergantung pada teks.
- **Survei tanpa komentar tidak dianalisis.** Backend tidak memanggil AI, `sentimen` dan `kategori` dibiarkan kosong,
  `status_analisis = 'tanpa_komentar'` (migration 006). Endpoint menolak komentar kosong dengan 422.
- **Kategori tidak memuat sentimen per topik.** Kategori hanya menandai topik yang disebut, baik dipuji maupun
  dikeluhkan. Akibatnya, untuk komentar `campuran` tidak diketahui topik mana yang dikeluhkan; ringkasan mingguan
  menghitung keluhan dari komentar `negatif` saja dan pujian dari komentar `positif` saja.
- Setiap komentar punya **minimal satu kategori**. Komentar tanpa topik jelas masuk `lainnya`.

## 3. Sentimen (3 kelas)

| Nilai | Arti |
|---|---|
| `positif` | Isinya pujian |
| `negatif` | Isinya keluhan atau kekecewaan |
| `campuran` | Pujian dan keluhan dalam satu komentar ("enak tapi mahal") |

**Aturan `campuran`** (disepakati 27 Nov 2026): dipakai hanya bila ada kekecewaan nyata **dan** pujian nyata.
- Keluhan yang langsung "ditebus" ("antri lama tapi terbayar") = `positif`.
- Informasi atau deskripsi tanpa nada kecewa (tempat penuh di weekend, menu habis karena datang sore, aturan
  porsi, rasa dominan manis yang tidak dikeluhkan) bukan keluhan.
- Keluhan jelas tanpa pujian nyata ("lumayan lah" tidak dihitung) = `negatif`.

`netral` tidak dipakai (menggantikan daftar lama `positif`/`netral`/`negatif`), mengikuti kolom `label_3kelas` di
dataset. Kolom `label` (2 kelas: positif/negatif) juga tersedia; pilihan 2 atau 3 kelas untuk model dibahas saat
modelling, tetapi format API tetap 3 nilai.

## 4. Kategori (8 topik)

Sama dengan sheet `Kamus_Kategori` di dataset latih (`dataset_uji_latih_v3.xlsx`).

| Kategori | Topik | Isi / contoh |
|---|---|---|
| `rasa_makanan` | Rasa dan makanan | Rasa, bumbu, kematangan, porsi, manis/asin/alot/hambar, menu yang dipuji ("enak", "ayamnya juara") |
| `waktu_tunggu` | Waktu tunggu | Antre meja, waiting list, makanan lama datang, "lama", "lelet". "Pelayanan lama" diberi `waktu_tunggu` + `pelayanan` |
| `pelayanan` | Pelayanan | Sikap staf, kasir, pesanan salah/terlewat, reservasi, respons lambat, tukang parkir yang kasar |
| `harga` | Harga | Mahal/murah, sepadan atau tidak, tagihan, harga tidak tertera, kembalian. Tarif parkir masuk `fasilitas_kebersihan` |
| `suasana_tempat` | Suasana dan tempat | View, sejuk, panas/gerah, sempit/luas, ramai/penuh, berisik, asap rokok, lesehan |
| `fasilitas_kebersihan` | Fasilitas dan kebersihan | Parkir (termasuk tarif parkir), toilet, mushola, kotor, lalat, meja lengket |
| `lokasi_akses` | Lokasi dan akses | Jauh/dekat tol, kondisi jalan menuju lokasi, rute, sinyal, lokasi strategis/terpencil. "Jauh-jauh dari Bandung" dan "perjalanan jauh" hanyalah ungkapan asal pengunjung, tidak dihitung |
| `lainnya` | Lainnya | Menu habis/kosong, dan komentar tanpa topik jelas ("Mantap!", "Recommended"). Tidak dipakai bersama kategori lain kecuali menu habis |

## 5. Format

Request:
```json
{ "survey_id": 15, "rating": 4, "rating_rasa": 5, "rating_waktu_tunggu": 2, "rating_pelayanan": 4,
  "komentar": "Enak tapi nunggunya lama" }
```
`komentar` wajib, 1–1000 karakter. Rating 1–5 (aspek boleh `null`).

Response:
```json
{ "sentimen": "campuran", "kategori": ["rasa_makanan", "waktu_tunggu"], "skor_sentimen": 0.55, "model_versi": "dummy" }
```
`skor_sentimen` = keyakinan model terhadap sentimen yang dipilih (0–1).

## 6. Status saat ini

- **Implementasi:** LLM few-shot lewat klien bersama Roy (`sumping_ai.llm`), kode di `app/survei_llm.py`, 12 contoh
  berlabel di `data/survei/contoh_fewshot.json` (dari data latih, bukan data uji). Dipilih setelah perbandingan
  TF-IDF, IndoBERT, dan LLM (`ml/survei/README.md`): LLM terbaik di sentimen (macro-F1 ~0.95) dan kategori.
- **Mode:** `LLM_PROVIDER=groq` + `GROQ_API_KEY` di `ml/service/.env` -> LLM sungguhan. `LLM_PROVIDER=mock`
  (bawaan test) -> dummy kata kunci, tanpa jaringan.
- **Kegagalan:** LLM error (kuota, jaringan, retry habis) atau jawaban di luar daftar label -> HTTP 502
  `{"detail": "Analisis survei gagal, coba lagi nanti"}`. Backend menandai survei `gagal` dan mencoba lagi tiap 10 menit,
  maks 3 kali. Tidak ada model cadangan (keputusan 27 Nov 2026: cukup untuk prototype).
- **`skor_sentimen`:** LLM menjawab keyakinan `tinggi`/`sedang`/`rendah`, dipetakan ke 0.9/0.7/0.5. Ini keyakinan
  yang dilaporkan model sendiri, **bukan probabilitas terkalibrasi**.
- **Keamanan:** isi komentar dikirim sebagai satu string JSON dan prompt menyatakan komentar hanyalah data, jadi
  instruksi di dalam komentar tidak mengubah aturan. Log tidak memuat isi komentar.
- **Latensi:** sekitar 8,6 detik per komentar di uji Colab (median), kadang 13-15 detik; lihat catatan batas waktu
  di `docs/kontrak-api.md` (batas waktu #4).
- **Belum diuji dengan LLM sungguhan dari layanan ini** (sandbox tidak bisa menjangkau Groq); jalankan
  `ml/survei/scripts/coba_groq.py` untuk mengukur kode produksi pada data berlabel.
