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
| `lokasi_akses` | Lokasi dan akses | Jauh/dekat tol, jalan menuju lokasi, rute, sinyal, lokasi strategis. "Jauh-jauh dari X" (cerita perjalanan) tidak dihitung |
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

- Endpoint masih **dummy**: kata kunci positif/negatif untuk sentimen dan kata kunci per topik untuk kategori.
  Tujuannya hanya agar backend dan web bisa dikerjakan dengan format akhir.
- Model sungguhan dilatih dari `dataset_uji_latih_v3.xlsx` (data uji 210 ulasan asli; data latih 840 ulasan, asli +
  sintetis). Pilihan model (TF-IDF, IndoBERT, LLM few-shot) dibahas terpisah sebelum dikerjakan.
