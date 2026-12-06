# Dataset ulasan Google Maps

Dataset untuk melatih dan menguji klasifikasi survei (sentimen + kategori) milik Daffa, dan untuk menguji ringkasan survei mingguan.

> **Status 6 Desember 2026: data yang dipakai adalah dataset klasifikasi survei Daffa.** File `ml/survei/data/dataset_uji_latih_v4.xlsx` (di luar repo) berisi 210 ulasan uji asli, 246 ulasan latih asli + 594 sintetis, dan 330 ulasan cadangan. Data ini sudah **divalidasi dan set ujinya dikunci dengan hash** (lihat "Dataset klasifikasi survei: validasi dan kunci"); model yang dipakai layanan sudah diputuskan (lihat "Klasifikasi survei: model terpilih"). **Pemeriksaan dua pelabel selesai 6 Des**: kappa 0,877 untuk sentimen 3 kelas dan 0,947–1,000 untuk label lain; 9 perbedaan menunggu keputusan bersama Daffa. Skrip pengambil ulasan di folder ini hanya mendapat 5 ulasan per cabang karena tampilan terbatas tanpa login (lihat "Hasil scraping 24 November"), dan cara Daffa mengumpulkan ulasan belum tercatat di dokumen ini. Bagian "Pembersihan" sampai "Kappa" menjelaskan pipeline lama folder ini (skema label lama); angka bertanda "demo" berasal dari data sintetis dan tidak boleh dikutip sebagai hasil.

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

Tidak dihitung untuk pipeline lama ini, karena label manualnya tidak diisi: data uji memakai dataset Daffa (`DECISIONS.md` no. 74). Kappa dataset itu ada di bagian "Dataset klasifikasi survei: validasi dan kunci" (`reports/survey_label_agreement.md`), dengan aturan yang sama: interpretasi Landis & Koch, dan pedoman label diperjelas bila kappa suatu label di bawah 0,60.

## Klasifikasi survei: model terpilih

Keputusan Daffa (dikonfirmasi 4 Des 2026): **LLM few-shot (Groq `openai/gpt-oss-120b`) dipakai di layanan** (`POST /ai/survey/analyze`, `ml/service/app/survei_llm.py`). IndoBERT dan TF-IDF hanya pembanding. Skrip, notebook, dan rincian per kelas ada di `ml/survei/README.md` dan `ml/survei/reports/hasil_perbandingan.json`.

**Data** (menurut `ml/survei/README.md`; file berisi teks ulasan asli sehingga tidak di-commit):

- Data uji: 210 ulasan asli Google Maps, hanya untuk penilaian akhir. Labelnya dari Daffa (dibantu LLM lalu dicek manual); 50 di antaranya dilabeli ulang secara mandiri oleh Roy pada 6 Des 2026 (kappa sentimen 3 kelas 0,877, label lain 0,947–1,000; lihat "Dataset klasifikasi survei: validasi dan kunci"). Klaim "sepakat 50 dari 50" di `ml/survei/README.md` ditulis sebelum pelabelan kedua dilakukan, jadi yang dikutip adalah angka di `reports/survey_label_agreement.md`.
- Data latih: 840 baris (246 ulasan asli + 594 komentar sintetis). 20% ulasan asli dipisah sebagai validasi untuk memilih epoch, ambang, dan cara gabungan. Data sintetis hanya ada di data latih.
- Label: sentimen positif/negatif/campuran dan 8 kategori multi-label, sesuai kontrak dan `ml/service/docs/rancangan_analisis_survei.md`. Skema ini berbeda dari skema lama pipeline di folder ini (positif/netral/negatif + 5 kategori).

**Hasil pada 210 data uji** (macro-F1, 27 Nov 2026, label v3; pada label v4 LLM menjadi 0,95 sentimen dan 0,846 kategori):

| Model | Sentimen 3 kelas | Sentimen 2 kelas | Kategori |
| --- | --- | --- | --- |
| LLM few-shot `gpt-oss-120b` (**dipakai**) | **0,94** | **0,96** | **0,85** |
| IndoBERT `indobert-base-p1` (rata-rata 3 seed) | 0,85 ± 0,04 | 0,91 ± 0,02 | 0,76 |
| TF-IDF + regresi logistik (latih asli + sintetis) | 0,69 | 0,85 | 0,77 |

Kolom kategori memakai model saja, tanpa gabungan kata kunci. Dengan gabungan kata kunci, TF-IDF naik ke 0,82 sedangkan LLM justru 0,84, jadi layanan memakai LLM tanpa gabungan.

**Alasan:** LLM unggul di sentimen maupun kategori. Latensinya ±8,6 detik per komentar (IndoBERT ±10 ms di GPU T4), tetapi analisis survei berjalan di latar belakang setelah survei disimpan, jadi pelanggan tidak menunggu. IndoBERT butuh GPU agar cepat, sedangkan server produksi tidak punya GPU.

**Catatan kejujuran hasil:**

- Label dataset dibuat dengan bantuan LLM lalu dicek manual, jadi skor LLM bisa sedikit lebih tinggi karena cara pandangnya mirip dengan pelabel.
- Label v4 (6 label diubah) dan prompt baru diturunkan dari kesalahan model di data uji yang sama, sehingga 210 data uji tidak lagi murni untuk menilai prompt baru. Konfirmasi pada 56 ulasan asli yang belum pernah dilihat (`Cadangan_Real`): akurasi sentimen 0,946 dan macro-F1 kategori 0,921. Labelnya usulan LLM yang diperiksa Daffa, dan hampir semuanya bintang 4–5, jadi sentimen negatif tidak teruji di sana.
- Pemeriksaan dua pelabel (lihat bagian berikutnya) memakai Panduan yang memuat aturan perbaikan v4, dan dua dari 50 sampelnya adalah baris yang diubah di v4. Pengaruhnya kecil (tanpa keduanya kappa sentimen 3 kelas 0,872), tetapi kappa ini mengukur konsistensi dua anggota tim yang memakai pedoman yang sama, bukan kebenaran label.
- Set uji dikunci dengan hash pada 4 Des 2026, **sesudah** eksperimen. Kunci ini hanya membuktikan data tidak berubah sejak tanggal itu, bukan bahwa data tidak berubah sebelum eksperimen.
- Data uji didominasi Cabang 1 (164 dari 210), padahal Cabang 2 adalah cabang sasaran aplikasi. Data uji juga sengaja seimbang (105 positif, 105 negatif menurut label 2 kelas), jauh dari sebaran ulasan asli yang condong positif, sehingga skor di atas tidak menggambarkan sebaran komentar survei sungguhan.
- Cadangan otomatis di produksi (`LLM_FALLBACK_PROVIDER=gemini`) belum dievaluasi untuk analisis survei.

## Dataset klasifikasi survei: validasi dan kunci

Perintah (dari `ml/assistant`, butuh `openpyxl`): `python scripts/survey_dataset.py validasi | kunci [--verify] | siapkan-label | kappa [--label <xlsx>]`. Kode: `src/sumping_ai/reviews/survey_dataset.py`. File yang berisi teks ulasan hanya ditulis ke `ml/survei/data/` (di-gitignore); yang di-commit hanya laporan dan file kunci berisi id dan angka.

**Versi data.** Roy menerima v3 dari Daffa (4 Des 2026), lalu membuat v4 dengan skrip Daffa sendiri (`ml/survei/scripts/perbaiki_label_v4.py`, 6 perubahan label). Label v3 cocok 210 dari 210 dengan file prediksi Daffa yang ter-commit (`ml/survei/reports/prediksi_tfidf_*.csv`), jadi data yang diterima sama dengan yang dipakai Daffa; v4 berbeda tepat di 2 label sentimen yang diubah skrip itu.

**Validasi** (`reports/survey_dataset_validation.md`): **lolos**. Semua pemeriksaan wajib bernilai 0: tidak ada kolom identitas pengulas, id atau hash ganda, ulasan sintetis di data uji, ulasan kosong, duplikat di data uji, **kebocoran** ulasan uji ke data latih asli maupun sintetis (sama persis atau hampir sama, kemiripan ≥ 92), sisa kontak, maupun label yang tidak konsisten. Hasil cek manual untuk pemeriksaan heuristik:

| Pemeriksaan | Ditandai | Hasil cek manual |
| --- | --- | --- |
| Sisa pola kontak | 1 sebelum perbaikan | Harga "@2.500" terbaca sebagai akun media sosial. Pola akun di `anonymize.py` diperbaiki (wajib ada huruf) dan diberi tes; setelahnya 0 |
| Sisa pola nama | 6 | 5 bukan nama (kata seperti "SAMA", "Ga", "Dengan", "asep" rokok, "teteh gemini"). 1 nama depan pelayan di `c1_0059`, sheet Cadangan_Real (tidak dipakai latih maupun uji): sebaiknya disamarkan `[NAMA]` di file Daffa |
| Tidak menyebut hal terkait restoran | 12 (data uji) | Semua membahas kunjungan; ulasan sangat pendek atau slang ("Banyak lalat", "WL nya panjang") yang tidak dikenali daftar kata kunci |
| `kat_lainnya` bersama kategori lain | 7 (data uji) | Ketujuhnya membahas menu habis atau ketersediaan menu, sesuai Kamus_Kategori |

**Kunci set uji** (`data/reviews/labeling/survey_test_set.lock`): 210 baris, SHA-256 `c6c982a38e55711c11cd5da4eccdbd6b61bbf227be720347c5802cb84717c526`, dikunci 4 Des 2026. Yang di-hash adalah bentuk tetap Data_Uji (kolom id, cabang, rating, teks, `label_3kelas`, `label`, `kat_*`; urut id; UTF-8), bukan file xlsx yang isinya berubah setiap disimpan ulang. Siapa pun yang memegang xlsx yang sama bisa memverifikasi dengan `kunci --verify`.

**Pemeriksaan dua pelabel** (selesai 6 Des 2026; perbedaan menunggu keputusan bersama Daffa):

1. `siapkan-label` memilih 50 ulasan data uji secara acak bertingkat (sentimen 3 kelas × cabang, seed 42; daftar id di `data/reviews/labeling/survey_overlap.json`): 19 negatif, 18 positif, 13 campuran; 39 Cabang 1, 11 Cabang 2.
2. Lembar `ml/survei/data/label_pelabel_kedua.xlsx` hanya berisi id dan teks, **tanpa label Daffa dan tanpa rating bintang**, dengan pilihan isian terkunci dan sheet Panduan (aturan sentimen dari `ml/service/docs/rancangan_analisis_survei.md` dan definisi kategori dari Kamus_Kategori).
3. Roy mengisi lembar itu secara mandiri (disimpan sebagai `label_pelabel_kedua_real.xlsx`; 29 baris diberi catatan), lalu `kappa --label ../survei/data/label_pelabel_kedua_real.xlsx` menghitung kesepakatan dan Cohen's kappa per label (`reports/survey_label_agreement.md`) dan menulis daftar perbedaan beserta teksnya ke `ml/survei/data/overlap_beda.csv` untuk didiskusikan.
4. Bila diskusi mengubah label dataset, perubahan dicatat di sheet Log_Perubahan, set uji dikunci ulang (`kunci --force --note "<alasan>"`), dan skor model yang terdampak dihitung ulang.

**Hasil** (6 Des 2026, `reports/survey_label_agreement.md`): 42 dari 50 ulasan sama persis di semua label.

| Label | Sepakat | Cohen's kappa |
| --- | --- | --- |
| `label_3kelas` | 46/50 | 0,877 |
| `label` | 49/50 | 0,960 |
| `kat_rasa_makanan`, `kat_waktu_tunggu`, `kat_pelayanan`, `kat_fasilitas_kebersihan` | 49/50 | 0,947–0,958 |
| `kat_harga`, `kat_suasana_tempat`, `kat_lokasi_akses`, `kat_lainnya` | 50/50 | 1,000 |

Semua label masuk "sangat kuat" (Landis & Koch), jadi pedoman tidak perlu dirombak. Sembilan perbedaan di delapan ulasan mengelompok (alasan pelabel kedua diambil dari kolom `catatan`):

- **Sentimen 3 kelas (4), semuanya di batas campuran.** Dataset `campuran`. Pelabel kedua memilih `positif` karena keluhan antre ditebus pemandangan (`c1_0656`), rasa manis dan pedas hanya deskripsi (`c1_0848`, mirip `c1_1040` yang diubah ke `positif` di v4), dan tidak bisa reservasi hanya info (`c1_1099`); serta `negatif` karena "kecuali ..." bukan pujian eksplisit (`c2_0112`).
- **Kesan dominan ulasan campuran (1).** `c1_0873`: pujian rasa lawan keluhan porsi; dataset `positif`, pelabel kedua `negatif`. Panduan belum punya aturan bila keduanya sama kuat.
- **Kategori (4), semuanya 1 di pelabel kedua dan 0 di dataset.** `waktu_tunggu` untuk "pelayanan cepat" (`c1_0295`; Kamus_Kategori hanya menyebut "pelayanan lama"), `pelayanan` untuk tidak bisa reservasi (`c1_1099`), `rasa_makanan` untuk pertanyaan soal porsi (`c1_1194`), dan `fasilitas_kebersihan` untuk tidak ada kipas atau AC (`c1_0973`; belum ada di Kamus_Kategori).

Dua sampel (`c1_1040`, `c1_0295`) adalah baris yang diubah di v4, dan aturan perubahannya ikut masuk Panduan. Tanpa keduanya kappa `label_3kelas` 0,872 dan label lain tetap ≥ 0,946. Catatan pelabel kedua juga menandai dua teks uji yang terpotong di tengah kalimat (`c1_0957`, `c1_0959`) dan tidak mencatat nama orang yang lolos anonimisasi. Label dataset belum diubah; keputusannya diambil bersama Daffa dari teks dan Panduan saja, tanpa melihat prediksi model (`DECISIONS.md` no. 90).

## Memuat set uji terkunci (pipeline folder ini)

```python
from sumping_ai.reviews import load_locked_test_set

test = load_locked_test_set("data/reviews/labeling/test_set_locked.csv")   # melempar LockError bila hash berubah
```

- Data latih: `reviews_weak_labels.csv` (kolom `sentimen_lemah`, `kategori_lemah`).
- Data uji: `test_set_locked.csv` (kolom `sentimen`, `kat_rasa`, `kat_waktu_tunggu`, `kat_pelayanan`, `kat_kebersihan`, `kat_lainnya`). Selalu dimuat lewat fungsi di atas supaya hash diverifikasi.
- Rencana awal: set uji dikunci di akhir minggu 2, sebelum eksperimen LLM few-shot vs IndoBERT. Kenyataannya eksperimen Daffa berjalan 27 Nov dengan dataset sendiri, tanpa lewat file ini (lihat bagian sebelumnya).
