# Dataset ulasan Google Maps

Dataset untuk melatih dan menguji klasifikasi survei (sentimen + kategori) milik Daffa, dan untuk menguji ringkasan survei mingguan.

> **Status 24 November 2026: data lengkap belum terkumpul.** Skrip pengambil ulasan sudah dijalankan untuk kedua cabang, tetapi Google Maps memberi *tampilan terbatas* pada browser tanpa login sehingga hanya 5 ulasan per cabang yang terlihat (lihat "Hasil scraping 24 November"). Data lengkap menunggu ekspor ulasan dari pemilik atau salin manual. Semua angka contoh bertanda "demo" berasal dari data sintetis dan tidak boleh dikutip sebagai hasil. Bagian "Statistik" diisi setelah `scripts/process_reviews.py` dijalankan pada data lengkap.

## Sumber dan izin

Ulasan publik Warung Pengkolan Jati di Google Maps: Cabang 2 sebagai sumber utama dan Cabang 1 untuk menambah jumlah data (keduanya sudah diizinkan pemilik). PIC mengizinkan pemakaian informasi publik Google Maps. Data hanya untuk keperluan akademik capstone, tidak disebarluaskan, dan file mentah tidak di-commit.

## Hasil scraping 24 November

| Cabang | Ulasan terlihat tanpa login | Diambil | Catatan |
| --- | --- | --- | --- |
| Cabang 2 (Warung Pengkolan Jati 2) | 5 (halaman menyebut ±265 ulasan lain) | 5 | Teks terpotong ("Lainnya" tidak bisa dibuka) |
| Cabang 1 (Warung Pengkolan Jati) | 5 | 5 | Sama |

Penyebab: banner "Anda melihat tampilan terbatas dari Google Maps" dengan tombol Login. Tombol "Lihat ulasan lainnya" dan menu urutan baru aktif setelah login, dan mode headless bahkan tidak mendapat tab Ulasan. Skrip tidak login otomatis dan tidak menyamarkan browser (batasan tim). Kesepuluh ulasan lolos uji pipeline (anonimisasi, pembersihan, validasi) di folder sementara; jumlahnya terlalu sedikit untuk dipakai.

Jalur data lengkap, berurutan menurut prioritas:

1. **Ekspor pemilik Google Business Profile** (owner sudah memberi izin), diimpor dengan `scripts/import_owner_reviews.py`. Tanggal ulasan menjadi persis, bukan perkiraan dari tanggal relatif.
2. **Salin manual** ke `data/reviews/raw/ulasan_manual_template.csv` oleh anggota tim yang membuka Google Maps dengan akunnya sendiri di browser biasa.

## Metode pengumpulan

### Perubahan dari Project Plan

Project Plan menulis ulasan "dikumpulkan secara manual dari halaman ulasan". Pada 19 November 2026 tim memutuskan memakai **skrip pengambil ulasan otomatis satu kali jalan** (`scripts/scrape_gmaps_reviews.py`), karena pengumpulan manual ratusan ulasan memakan waktu minggu pertama. Template manual tetap disediakan sebagai cadangan. Perubahan metode ini perlu dicatat di laporan kemajuan berikutnya.

### Cara kerja skrip

1. Membuka URL cabang dengan `hl=id`, menutup dialog cookie, membuka tab "Ulasan", dan mengatur urutan (bawaan: terbaru).
2. Menggulir panel ulasan dengan jeda acak 1,5–3,5 detik dan membuka teks terpotong ("Lainnya").
3. Per ulasan hanya mengambil: rating (dari aria-label bintang), tanggal relatif, teks ulasan, dan ada/tidaknya balasan pemilik.
4. ID ulasan disimpan sebagai hash SHA-256. Tanggal relatif ("2 bulan lalu") dikonversi menjadi perkiraan bulan `YYYY-MM`; teks aslinya disimpan di `tanggal_relatif`.
5. Berhenti bila: jumlah maksimum tercapai, tidak ada ulasan baru setelah 8 guliran, atau CAPTCHA/halaman blokir terdeteksi.

### Batasan yang dipatuhi

- Sekali jalan per cabang (skrip menolak jalan lagi bila hasil cabang itu sudah ada), satu halaman, berurutan, tanpa paralel.
- Tanpa proxy, rotasi akun, atau penyamaran browser.
- CAPTCHA tidak dilewati: skrip berhenti, menyimpan hasil sementara, dan mencatatnya di log.
- Nama pengulas, foto, tautan profil, jumlah ulasan pengulas, dan status Local Guide tidak pernah dibaca. Elemen-elemennya dibuang dari HTML sebelum teks diambil. HTML halaman tidak ditulis ke disk.
- Isi balasan pemilik tidak disimpan, hanya ada/tidaknya.

### Risiko metode ini

- Pengambilan otomatis bisa tidak sejalan dengan ketentuan layanan Google Maps. Tim memilihnya untuk keperluan akademik berskala kecil, sekali jalan, dengan batasan di atas. Jika pembimbing atau PIC keberatan, pakai template manual.
- Selector halaman bisa berubah kapan saja; per 24 Nov 2026 tab Ulasan, kartu ulasan, dan rating sudah cocok, sedangkan urutan, guliran, dan "Lainnya" belum bisa diverifikasi karena tampilan terbatas.
- Google Maps membatasi tampilan untuk browser tanpa login (hanya 5 ulasan), sehingga metode ini tidak cukup untuk mengumpulkan ratusan ulasan.
- Dengan `hl=id`, ulasan berbahasa asing bisa tampil sebagai terjemahan otomatis.

## Pembersihan dan anonimisasi

`scripts/process_reviews.py` menggabungkan semua file di `data/reviews/raw/` (hasil scraping dan isian manual), lalu:

| Langkah | Rincian |
| --- | --- |
| Buang kolom identitas | Kolom bernama nama/foto/profil/tautan di file isian dibuang saat dimuat, dengan peringatan |
| Normalisasi | Unicode NFKC, spasi, emoji berulang, tanda baca dan huruf berulang |
| Buang ulasan kosong | Tanpa teks, atau hanya emoji/tanda baca |
| Buang rating tidak valid | Di luar 1–5 |
| Anonimisasi teks | Nama orang -> `[NAMA]` (sapaan + nama, dan daftar nama umum); nomor HP, email, akun media sosial, tautan -> `[KONTAK]` |
| Duplikat | `review_id` sama; teks sama setelah normalisasi; atau kemiripan >= 92 untuk teks >= 30 karakter |
| Deteksi bahasa | `id`, `en`, `su`, `campuran`, `tidak_diketahui` (heuristik, bila tidak diisi manual) |
| Tandai tidak relevan | `tidak_relevan=True` bila tidak ada kata terkait restoran; perlu dicek manual, tidak ikut disampel untuk set uji |

Keluaran: `data/reviews/processed/reviews_clean.csv`.

Anonimisasi nama bersifat heuristik, bukan NER. Validasi memeriksa sisa pola, tetapi nama yang tidak ada di daftar dan tanpa sapaan bisa lolos. Pelabel diminta menandai nama yang masih terlihat saat melabeli.

## Validasi

`reports/reviews_validation.md` (dibuat ulang setiap `process_reviews.py` dijalankan) memeriksa, dan semuanya harus 0: sisa pola identitas di teks, duplikat tersisa, ulasan kosong tersisa, dan kolom identitas pengulas. Laporan juga memuat jumlah ulasan, jumlah yang dibuang per alasan, distribusi rating, bahasa, cabang, metode, dan panjang teks.

## Statistik

Belum ada (menunggu data asli). Salin dari `reports/reviews_validation.md` setelah pipeline dijalankan: jumlah ulasan mentah dan bersih, duplikat terbuang, distribusi rating, distribusi bahasa, dan panjang teks.

Sebagai bukti pipeline berjalan, uji alur pada data demo sintetis (`reports/demo/`): 578 baris mentah -> 448 bersih (19 kosong dan 111 duplikat dibuang, 3 nama dan 3 kontak dianonimkan), validasi lolos.

## Kamus data

Lihat `docs/kamus_data_ulasan.md` (dihasilkan `sumping_ai.reviews.data_dictionary`): kolom data mentah, data bersih, data latih berlabel lemah, file pelabelan, dan set uji terkunci.

## Label

### Label latih (lemah)

`data/reviews/processed/reviews_weak_labels.csv`, hanya untuk pelatihan:

- **Sentimen** dari rating: 1–2 negatif, 3 netral, 4–5 positif.
- **Kategori** multi-label {rasa, waktu_tunggu, pelayanan, kebersihan, lainnya} dari LLM few-shot dengan keluaran JSON (`--weak-labels llm`). Bila LLM tidak tersedia atau satu batch gagal, dipakai aturan kata kunci; kolom `sumber_label_kategori` mencatat asalnya.
- Ulasan yang masuk set uji dikeluarkan dari file ini.

Cadangan bila ada kelas sentimen di bawah 10% data latih: tambah ulasan Cabang 1, atau `--augment-if-needed` yang menambah komentar buatan LLM bertanda `sumber=sintetis`, hanya di data latih. Belum dijalankan.

### Label manual (data uji)

1. `scripts/make_label_set.py` mengambil 300 ulasan acak bertingkat (rating × bahasa) menjadi `label_roy.csv` dan `label_daffa.csv`: masing-masing 175 baris, 50 di antaranya sama (overlap). Kolom rating tidak disertakan agar label tidak terpengaruh bintang.
2. Roy dan Daffa mengisi `sentimen` (positif/netral/negatif) dan `kat_*` (1/0) mengikuti pedoman label Daffa.
3. `scripts/check_agreement.py` menghitung Cohen's kappa pada 50 baris overlap.
4. Baris overlap yang berbeda didiskusikan; hasilnya disimpan di `labeling/overlap_resolved.csv`.
5. `scripts/lock_test_set.py` menggabungkan label final menjadi `test_set_locked.csv` dan menyimpan hash SHA-256 di `test_set.lock`.

### Kappa

Belum ada (label manual belum diisi). `reports/label_agreement.md` akan memuat kappa dan persen kesepakatan untuk sentimen dan tiap kategori, dengan interpretasi Landis & Koch. Bila kappa suatu label di bawah 0,60, pedoman label diperjelas sebelum set uji dikunci.

## Pemakaian untuk klasifikasi survei (Daffa)

```python
from sumping_ai.reviews import load_locked_test_set

test = load_locked_test_set("data/reviews/labeling/test_set_locked.csv")   # melempar LockError bila hash berubah
```

- Data latih: `reviews_weak_labels.csv` (kolom `sentimen_lemah`, `kategori_lemah`).
- Data uji: `test_set_locked.csv` (kolom `sentimen`, `kat_rasa`, `kat_waktu_tunggu`, `kat_pelayanan`, `kat_kebersihan`, `kat_lainnya`). Selalu dimuat lewat fungsi di atas supaya hash diverifikasi.
- Set uji dikunci di akhir minggu 2, sebelum eksperimen LLM few-shot vs IndoBERT. Setelah itu tidak boleh diubah.
