# Ringkasan survei mingguan

Menghasilkan ringkasan statistik, hal yang paling sering dipuji, dan tiga keluhan teratas untuk dashboard manager, dari survei yang sudah diklasifikasikan model Daffa. Kode: `src/sumping_ai/survey/weekly_summary.py`. Endpoint: `POST /ai/survey/summary` (kontrak di `docs/kontrak-api.md`; rincian API di `docs/api_ai.md`).

## Masukan

Backend mengirim survei periode `dari`..`sampai` (maks. 500), dengan field yang sama seperti tabel `surveys`:

| Field | Isi |
| --- | --- |
| `rating` | 1–5, wajib |
| `rating_rasa`, `rating_waktu_tunggu`, `rating_pelayanan` | 1–5, opsional (aspek dari PIC) |
| `komentar` | Teks komentar, boleh kosong |
| `sentimen` | `positif`, `campuran`, `negatif`, atau null (belum dianalisis atau tanpa komentar) |
| `kategori` | Daftar topik dari `rasa_makanan`, `waktu_tunggu`, `pelayanan`, `harga`, `suasana_tempat`, `fasilitas_kebersihan`, `lokasi_akses`, `lainnya`, boleh null |
| `waktu` | ISO 8601 UTC; dikelompokkan per tanggal WIB |

CLI juga menerima CSV dengan kolom yang sama (`tanggal` `YYYY-MM-DD` boleh menggantikan `waktu`), atau CSV hasil klasifikasi format lama (`response_id, tanggal, rating, komentar, pred_sentiment, pred_categories`; kategori boleh `rasa_makanan;pelayanan`, `rasa_makanan, pelayanan`, atau `["rasa_makanan"]`; nama kategori lama seperti `rasa` dan `kebersihan` tidak dikenali). Baris dengan tanggal atau rating tidak valid dilewati; sentimen di luar tiga nilai dianggap belum dianalisis.

## Cara kerja

1. **Statistik dihitung pandas, bukan LLM**: jumlah respons, rata-rata rating, distribusi sentimen (dari respons yang sudah dianalisis), jumlah yang belum dianalisis, rata-rata tiap aspek, keluhan per kategori, pujian per kategori, dan perubahan dari periode sebelumnya dengan panjang yang sama (bila datanya ikut tersedia). Keluhan = kategori pada respons bersentimen negatif; pujian = kategori pada respons positif. Respons `campuran` hanya masuk sebaran sentimen.
2. **Poin disusun deterministik**:
   - `poin_perbaikan`: paling banyak tiga keluhan teratas, masing-masing dengan jumlah respons, saran tindakan baku per kategori, dan satu kutipan. Kutipan dianonimkan (`[NAMA]`, `[KONTAK]`) dan dipotong 160 karakter.
   - `poin_positif`: kategori yang paling sering dipuji (maks. dua) dan aspek dengan rata-rata tertinggi bila ≥ 4.
3. **LLM hanya menulis `ringkasan`**: satu paragraf 80–150 kata dari statistik tersebut.
4. **Validasi `ringkasan`**: setiap angka harus ada di statistik; kalimat yang membicarakan keluhan (memuat kata seperti "keluhan", "mengeluhkan", "kurang", "lama", "mengecewakan", "negatif") hanya boleh menyebut kategori keluhan teratas; kalimat lain hanya boleh menyebut kategori yang ada di keluhan, pujian, atau aspek; panjang 80–150 kata.
5. Tidak lolos -> regenerasi dengan daftar pelanggarannya (maksimal 2 kali) -> jika tetap tidak lolos atau LLM gagal, dipakai **narasi templat deterministik** yang hanya memuat angka dan kategori dari statistik.
6. Periode tanpa data -> `ringkasan="Belum ada data survei untuk minggu ini"`, kedua daftar poin kosong, tanpa memanggil LLM.

## Keluaran

```json
{"ringkasan": "Pada periode 2026-12-07 sampai 2026-12-13 terkumpul 20 respons survei dengan rata-rata rating 3,85 dari 5. ...",
 "poin_positif": ["Rasa dan makanan paling sering dipuji: 12 dari 12 respons positif menyinggung hal ini.", "Rata-rata nilai aspek rasa 5 dari 5."],
 "poin_perbaikan": ["Waktu tunggu (4 dari 5 respons negatif): Pantau waktu tunggu meja dan pesanan pada jam sibuk, lalu sesuaikan jumlah petugas atau alur dapur. Contoh komentar: \"...\"",
                    "Pelayanan (2 dari 5 respons negatif): ...", "Rasa dan makanan (1 dari 5 respons negatif): ..."],
 "model_versi": "templat"}
```

`model_versi` berisi `<provider>:<model>` bila `ringkasan` ditulis LLM, atau `templat`. CLI menambahkan `statistik` (semua angka di atas) agar bisa diperiksa; API hanya mengirim empat field kontrak.

## Menguji tanpa data survei asli

```powershell
python scripts/weekly_summary.py --from-reviews --demo      # ulasan demo + label latih -> data/survey/survey_demo_dari_ulasan.csv
python scripts/weekly_summary.py --dari 2026-02-09 --input data/survey/survey_demo_dari_ulasan.csv --no-llm
```

`--sampai` bawaannya `--dari` + 6 hari; `--week-start` masih diterima sebagai nama lain `--dari`. Konverter memberi tiap ulasan tanggal di dalam bulan ulasannya (hari diturunkan dari hash ID), karena Google Maps tidak memberi tanggal pasti.

## Hasil uji

`pytest tests/test_weekly_summary.py`: 23 test lolos, mencakup statistik, survei belum dianalisis, pengelompokan tanggal WIB, kutipan anonim, perubahan periode, poin deterministik, penolakan angka dan keluhan yang tidak ada di data (termasuk kata berimbuhan seperti "mengeluhkan"), regenerasi, templat cadangan, periode kosong, dan CSV format lama. `tests/test_api.py` menguji endpoint, cache, dan validasi 422. Contoh keluaran dari data demo sintetis: `reports/demo/ringkasan_mingguan_contoh.json`.

### Evaluasi ringkasan (rencana uji Project Plan)

`python scripts/eval_summary.py` menjalankan ringkasan pada 8 minggu dengan respons terbanyak ditambah satu minggu kosong, lalu memeriksa kriteria Project Plan: ringkasan tidak memuat keluhan yang tidak ada di data, dan minggu tanpa data menampilkan pesan. Hasil pada data demo sintetis (136 respons, 24 Nov 2026):

| Penulis narasi | Narasi akhir lolos validasi | `poin_perbaikan` hanya dari data | Minggu kosong benar | Narasi LLM diterima (percobaan pertama / setelah regenerasi) | Jatuh ke templat | Latensi p50 |
| --- | --- | --- | --- | --- | --- | --- |
| Templat (`--no-llm`) | 8/8 | 8/8 | 1/1 | - | 8 | - |
| Groq `openai/gpt-oss-120b` | 8/8 | 8/8 | 1/1 | 4/7 (57%) / 5/7 (71%) | 3 (1 karena narasi tetap ditolak, 2 karena panggilan LLM gagal sementara) | 7,7 detik |

Narasi LLM yang ditolak validator memuat angka yang tidak ada di statistik (mis. "40"), menyebut kategori yang tidak dikeluhkan, atau kurang dari 80 kata. Regenerasi memperbaikinya pada sebagian minggu; sisanya diganti narasi templat, jadi yang sampai ke manager selalu lolos validasi. Laporan: `reports/eval_ringkasan_templat.md`, `reports/eval_ringkasan_groq-openai-gpt-oss-120b.md`.

Belum diuji dengan survei asli dan keluaran classifier Daffa yang sesungguhnya; data demo berasal dari ulasan sintetis.

## Keterbatasan

- Mutu ringkasan mengikuti mutu klasifikasi: label yang salah menghasilkan statistik yang salah.
- "Keluhan" hanya dihitung dari respons negatif; keluhan di dalam respons `campuran` tidak masuk `poin_perbaikan`, karena kategori tidak memuat sentimen per topik (tidak diketahui topik mana yang dipuji dan mana yang dikeluhkan).
- Lewat API, backend hanya mengirim survei periode berjalan, jadi perbandingan dengan periode sebelumnya tidak muncul (hanya di CLI bila CSV memuat periode sebelumnya).
- Deteksi kalimat keluhan berbasis kata kunci: keluhan yang ditulis tanpa kata isyarat tentang kategori yang dipuji bisa lolos. Kalimat tanpa angka dan tanpa nama kategori tidak diverifikasi.
