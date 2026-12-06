# Laporan Evaluasi Model Rekomendasi Menu

> Berkas hasil: `ml/experiments/rekomendasi-hibrida-20261205/hasil/` (9 berkas JSON) · Artefak: `ml/models/hibrida_c1.joblib` · Pemakai: asesor Project Plan A26-CS156 dan Devario selaku pemilik fitur · Rujukan pengikat: Project Plan halaman 11 butir "Model rekomendasi menu" dan halaman 15 butir "Dokumentasi data dan model"

Dokumen ini memuat protokol evaluasi, hasil lima lipatan, hasil holdout yang dibuka sekali, bobot dan parameter final, artefak yang dihasilkan, isi sembilan berkas hasil, serta batas keberlakuan model rekomendasi menu Sumping.ai.

## 1. Untuk siapa dokumen ini

Asesor Project Plan memakai bagian 5 sampai 11 untuk memeriksa apakah klaim Hit Rate@K dan Precision@K di atas baseline popularitas benar-benar terukur, dan dengan protokol apa. Devario memakai bagian 4, 8, dan 9 saat harus menjelaskan ulang cara angka itu dihasilkan atau saat membangun ulang artefak. Rayhan memakai bagian 12 karena di situ disebut mengapa model rekomendasi yang dipakai bukan model dengan HR@5 tertinggi. Farrel dan Juanda hanya perlu bagian 11 untuk tahu apa yang sudah dipenuhi terhadap bunyi rubrik.

## 2. Masalah yang diselesaikan

Menu digital menampilkan lima saran untuk setiap keranjang. Tanpa model, urutan saran diambil dari daftar tetap lima menu favorit yang ditulis di kode layanan, yaitu M03, M04, M11, M23, dan M05. Daftar itu tidak berubah menurut isi keranjang, jam, atau jenis hari, sehingga pelanggan yang sudah memesan satu menu tetap disarankan menu yang sama.

Rubrik halaman 11 meminta dua hal yang harus dibuktikan, bukan diklaim: rekomendasi mengikuti isi pesanan dan preferensi, serta menyaring menu habis. Dua hal itu hanya bisa dibuktikan kalau ada pembanding. Pembanding yang dipakai adalah baseline popularitas, yaitu model tanpa personalisasi yang mengurutkan menu menurut frekuensi pemesanan di data latih. Angka pada dokumen ini adalah hasil perbandingan itu pada data sintetis yang ikut repo.

## 3. Data yang dipakai

| Hal | Nilai |
|---|---|
| Sumber data | `ml/data/sintetis`, disalin ke `data/` eksperimen oleh `skrip/adaptasi_data.py` |
| Rentang | 2026-08-01 sampai 2026-11-28, 120 hari |
| Hari pengembangan | 102 hari, 2026-08-01 sampai 2026-11-10 |
| Hari holdout | 18 hari, 2026-11-11 sampai 2026-11-28 |
| Order pada data latih final | 10.827 order |
| Kasus uji pada lima lipatan | 8.000 keranjang, 1.517 sampai 1.709 per lipatan |
| Kasus uji pada holdout | 1.913 keranjang |
| Dua hari libur | 2026-08-17 dan 2026-08-25 diperlakukan hari biasa, mengikuti penanda di sumber data |

Data pesanan sintetis tidak punya pola waktu. Jenis menu dipilih dengan peluang tetap yang tidak berubah menurut jam, hari, atau keramaian, dan `jumlah_orang` hanya memengaruhi porsi. Satu-satunya pola yang ditanam eksplisit adalah asosiasi antar menu. Akibatnya dapat diduga lebih dahulu: komponen yang mengandalkan waktu dan keramaian tidak akan berguna, dan hasil di bagian 11 memang menunjukkan hal itu.

## 4. Protokol evaluasi dan alasan setiap pilihannya

Protokol dibekukan lebih dahulu di `run_config.json` pada 2026-12-05, sebelum holdout disentuh. Isinya:

| Ketetapan | Nilai | Alasan |
|---|---|---|
| Jumlah hari | 120 | Seluruh data sintetis yang tersedia, tanpa membuang hari |
| Fraksi holdout | 0,15 | 18 hari terakhir, yaitu 13 hari kerja dan 5 hari akhir pekan |
| Hari pengembangan | 102 | Sisanya setelah 18 hari holdout diambil dari ujung, yaitu 72 hari kerja dan 30 hari akhir pekan |
| Jumlah lipatan | 5 | Lima blok uji berurutan, masing-masing 15 hari |
| Blok uji per lipatan | 15 hari | Empat hari akhir pekan per blok, karena akhir pekan adalah hari terpadat |
| Embargo | 1 hari | Satu hari dibuang antara akhir data latih dan awal data uji |
| Seed | 42 | Semua pengundian memakai satu benih, sehingga hasil dapat diulang |
| k | 5 | Jumlah saran yang ditampilkan menu digital, sekaligus panjang daftar yang dinilai |

Pembelahan dilakukan pada batas hari, bukan pada batas keranjang. Satu hari berisi banyak keranjang dari kunjungan yang sama, sehingga membelah keranjang secara acak akan menaruh keranjang dari satu kunjungan di data latih dan keranjang lain dari kunjungan itu di data uji. Model lalu diuji pada pola yang sudah dilihatnya.

Lipatan memakai asal menggelinding, bukan k-fold acak. Data pesanan berurutan waktu, jadi urutan acak akan melatih model dari masa depan untuk menebak masa lalu. Latih selalu dimulai dari hari pertama, dan blok uji bergeser ke depan. Lipatan 1 melatih 26 hari, 2026-08-01 sampai 2026-08-26, membuang 2026-08-27 sebagai embargo, lalu menguji 2026-08-28 sampai 2026-09-11. Lipatan 5 melatih 86 hari sampai 2026-10-25, membuang 2026-10-26, lalu menguji 2026-10-27 sampai 2026-11-10.

Embargo satu hari dipakai karena pesanan pada hari terakhir data latih masih berjalan ketika blok uji dimulai. Tanpa jeda, satu kunjungan yang masuk sebelum tengah malam dan selesai sesudahnya bisa muncul di kedua sisi.

Holdout dijaga berkas penanda. Fungsi pembelah di `modul/bagi_waktu.py` menolak mengembalikan holdout kecuali pemanggil menyatakan izin dan berkas `holdout-terbuka.lock` ada. Berkas hasil mencatat `holdout_sudah_dibuka` bertanggal 2026-12-05T01:06:07+07:00, dan satu-satunya angka holdout di dokumen ini berasal dari pembukaan itu.

Aturan bisnis P1 diterapkan sama pada baseline dan pada hibrida. P1 membuang menu yang sudah ada di keranjang, membatasi minuman hanya bila keranjang belum punya minuman, dan mewajibkan saran berkategori makanan bila keranjang belum punya makanan. Catatan di `hasil_baseline.json` menyebut tanpa penyamaan ini perbandingan tidak sah: P1 mengubah isi lima saran pada 95,1% kasus dan menurunkan HR@5 sekitar 0,130. Penyaringan menu habis juga diterapkan pada kedua sisi lewat fungsi yang sama.

## 5. Hasil lima lipatan

| Lipatan | Hari latih | Tanggal uji | Kasus uji | HR@5 B1 | HR@5 hibrida | Selisih HR@5 | P@5 B1 | P@5 hibrida | Selisih P@5 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 26 | 2026-08-28 sampai 2026-09-11 | 1.517 | 0,778510 | 0,789057 | +0,010547 | 0,227423 | 0,231378 | +0,003955 |
| 2 | 41 | 2026-09-12 sampai 2026-09-26 | 1.605 | 0,795639 | 0,807477 | +0,011838 | 0,226667 | 0,232025 | +0,005358 |
| 3 | 56 | 2026-09-27 sampai 2026-10-11 | 1.709 | 0,787595 | 0,801053 | +0,013458 | 0,227970 | 0,232417 | +0,004447 |
| 4 | 71 | 2026-10-12 sampai 2026-10-26 | 1.601 | 0,774516 | 0,777639 | +0,003123 | 0,220612 | 0,220487 | -0,000125 |
| 5 | 86 | 2026-10-27 sampai 2026-11-10 | 1.568 | 0,796556 | 0,803571 | +0,007015 | 0,226786 | 0,231505 | +0,004719 |
| Rata-rata | | | 8.000 | 0,786563 | 0,795760 | +0,009196 | 0,225891 | 0,229562 | +0,003671 |

B1 adalah baseline popularitas, yaitu seluruh 53 menu diurutkan menurut frekuensi kemunculan di data latih lipatan itu, dengan pemecah seri menurut `menu_id`. B3 adalah baseline popularitas kondisional yang mengelompokkan data latih menurut jenis hari, tiga kantong jam, dan tiga kantong ukuran grup. B3 tidak lebih baik dari B1: HR@5 rata 0,786802 dan P@5 rata 0,225440. Kedua baseline memakai penyaring yang sama persis dengan hibrida, sehingga selisih yang tersisa berasal dari model, bukan dari perbedaan penyaringan.

Hibrida menang pada HR@5 di kelima lipatan, termasuk lipatan 4 yang paling tipis, yaitu +0,003123. Pada P@5 hibrida menang di empat lipatan dan kalah 0,000125 di lipatan 4. Klaim yang sah karena itu terbatas: hibrida unggul pada HR@5 di semua lipatan, sedangkan pada P@5 unggul pada rata-rata lima lipatan dengan satu lipatan kalah.

## 6. Selisih, selang kepercayaan, dan gerbang keputusan

| Ukuran | Nilai |
|---|---|
| HR@5 B1 rata-rata | 0,786563 |
| HR@5 hibrida rata-rata | 0,795760 |
| Selisih | +0,009196 |
| CI95 selisih | +0,005644 sampai +0,012228 |
| Lipatan yang dimenangkan hibrida | 5 dari 5 |
| Gerbang lulus | benar |

Selang kepercayaan tidak memuat nol, sehingga selisih 0,009196 tidak dapat dijelaskan oleh undian lipatan. Besarnya tetap kecil, yaitu 0,92 poin persen. Pada daftar lima saran, itu setara sekitar satu kasus tambahan yang benar dari setiap 109 keranjang.

Tiga gerbang ditetapkan sebelum hasil dilihat, dan ketiganya lulus. Gerbang pertama, HR@5 hibrida lebih tinggi dari baseline. Gerbang kedua, bobot final tidak lebih buruk dari bobot awal. Gerbang ketiga, saran tetap terisi pada minimal 4 dari 5 kasus keranjang kosong. Untuk keranjang kosong, `hasil_uji_repo.json` mencatat 4 dari 5 menu favorit tetap muncul pada beban dapur rendah maupun tinggi.

## 7. Hasil holdout yang dibuka sekali

Holdout dihitung satu kali pada 2026-12-05 setelah bobot dan parameter dibekukan, lalu tidak dipakai memilih apa pun.

| Ukuran | B1 popularitas | Hibrida C1 | Selisih |
|---|---|---|---|
| Kasus uji | 1.913 | 1.913 | |
| HR@5 | 0,786722 | 0,792473 | +0,005750 |
| P@5 | 0,224255 | 0,225301 | +0,001045 |
| NDCG@5 | 0,409354 | 0,413468 | +0,004114 |

Selisih holdout 0,005750 lebih kecil dari selisih rata-rata lima lipatan, 0,009196. Arahnya tetap sama, dan holdout tidak dipakai untuk menyetel ulang apa pun, sehingga angka 0,005750 diterima apa adanya sebagai perkiraan yang lebih konservatif. Fraksi keranjang di atas ambang dapur pada holdout 0,295348, sedangkan pada data latih 0,272005, jadi holdout sedikit lebih sibuk daripada data yang dipakai melatih.

## 8. Bobot dan parameter final

| Komponen | Bobot awal tercatat | Bobot final |
|---|---|---|
| Asosiasi antar menu | 0,50 | 0,50 |
| Kontekstual | 0,25 | 0,25 |
| Populer | 0,25 | 0,25 |

Bobot awal yang tercatat 0,50/0,25/0,25 adalah bentuk ternormalisasi dari 0,2/0,4/0,2, karena 0,2/0,4/0,2 berjumlah 0,8 dan bukan 1. Bentuk ternormalisasi itulah yang dipakai, dan catatan asalnya disimpan di `catatan_bobot`.

Dua penyapuan dijalankan untuk memastikan bobot dan parameter tidak dipilih dengan sembarangan. Penyapuan bobot mencoba 26 kombinasi pada lipatan 1 sampai 4 dan menyisakan lipatan 5 sebagai pemeriksa. Selisih dua kombinasi teratas 0,000897, di bawah ambang seri 0,005, sehingga bobot awal dipertahankan. Penyapuan parameter mencoba 9 kombinasi `kuantil_ambang` dan `min_support` pada lipatan 1 sampai 3. Selisih dua teratas 0,000037, juga di bawah 0,005, sehingga nilai protokol dipertahankan. Pemeriksaan pada lipatan 4 dan 5 tidak menunjukkan penurunan berarti.

| Parameter | Nilai final | Keterangan |
|---|---|---|
| `kuantil_ambang` | 0,8 | Ambang beban dapur, kuantil 80 dari beban pada data latih |
| `min_support` | 0,005 | Batas minimum kemunculan itemset |
| `max_len` | 3 | Panjang maksimum itemset, tidak disapukan |
| `min_confidence` | 0,1 | Batas minimum kepercayaan aturan, tidak disapukan |
| `ambang_dapur` | 6,0 | Ambang beban untuk komponen cepat saji |

Pada data latih final, sebaran beban pesanan per jam memiliki nilai tengah 3 dan nilai maksimum 16, dengan fraksi jam di atas ambang 0,272005. Artinya 27,20% jam sibuk cukup untuk menyalakan komponen cepat saji, dan sisanya tidak.

## 9. Artefak yang dihasilkan

| Hal | Nilai |
|---|---|
| Nama berkas | `ml/models/hibrida_c1.joblib` |
| Format | joblib |
| Kompresi | lzma, tingkat 3 |
| Ukuran | 296.198 byte |
| Jumlah aturan asosiasi | 9.577 |
| Deterministik | ya, dibangkitkan ulang menghasilkan berkas yang sama |
| SHA-256 | `05074f403d8ddc06d3733b83602aedc5d1763020454910e62a2ce77845e76df3` |
| Komponen kontekstual di dalam artefak | `cepat_saji`, `preferensi`, `andalan`, `paket` |
| Lama pembangunan | 19 detik |

Nilai SHA-256 di atas tidak disalin dari berkas hasil. Berkas artefak di repo dihitung ulang dengan `sha256sum` dan hasilnya sama persis dengan yang tercatat di `hasil_final.json`, begitu juga ukurannya, 296.198 byte. Sifat deterministik karena itu terverifikasi pada satu berkas nyata, bukan hanya diklaim.

Layanan membaca artefak ini dari `ml/models/` lewat jalur yang dihitung dari letak berkas, bukan jalur mutlak. Pola pengabaian di `.gitignore` hanya mencakup `ml/models/*.pkl` dan `ml/models/*.bin`, tidak `*.joblib`, sehingga artefak ini ikut ke dalam repo dan dapat dibaca siapa pun yang mengkloning repositori. Lima dari delapan belas berkas modul juga ada di `ml/service/app/rekomendasi/`, dan tiga di antaranya byte-identik.

## 10. Sembilan berkas hasil dan isinya

| Berkas | Byte | Isi satu baris |
|---|---|---|
| `hasil_baseline.json` | 8.925 | Skor B1 dan B3 pada lima lipatan, batas tanggal dan jumlah baris tiap lipatan, serta catatan penyamaan aturan P1 |
| `hasil_hibrida.json` | 3.629 | Skor hibrida pada lima lipatan, bobot yang dipakai, jumlah aturan per lipatan, dan ringkasan selisih beserta CI95 |
| `hasil_adu_model.json` | 3.756 | B5 regresi logistik dan EASE dengan parameter beku pada lima lipatan, berikut CI95 terhadap hibrida |
| `hasil_adu_model_cv.json` | 3.758 | B5 dan EASE dengan parameter dipilih per lipatan, sebagai pembanding versi beku |
| `hasil_sapu_bobot.json` | 10.437 | 26 kombinasi bobot pada lipatan 1 sampai 4, bobot terpilih, dan aturan keputusan ambang seri |
| `hasil_sapu_param.json` | 8.602 | 9 kombinasi `kuantil_ambang` dan `min_support`, nilai protokol yang dipertahankan, dan pemeriksaan lipatan 4 serta 5 |
| `hasil_holdout.json` | 1.131 | Holdout 18 hari yang dibuka sekali, 1.913 kasus, berikut catatan bahwa B5 tidak dihitung di sini |
| `hasil_final.json` | 2.340 | Bobot final, parameter final, rincian artefak termasuk hash, hari holdout, dan penanda validasi lulus |
| `hasil_uji_repo.json` | 2.869 | Empat gerbang jalur layanan, empat kasus uji berisi lima saran dan alasannya, serta latensi 500 panggilan |

Berkas `hasil_uji_repo.json` juga mencatat latensi jalur layanan: 500 panggilan memberi p50 1,056 milidetik dan p95 1,511 milidetik. Angka itu diukur pada satu mesin dan tidak boleh dikutip sebagai hasil uji beban. Versi model yang dilaporkan tiap kasus adalah `sumping-hibrida-v2` ditambah delapan karakter pertama hash artefak.

## 11. Kepatuhan terhadap rubrik

Bunyi rubrik halaman 11: "Model menghasilkan rekomendasi sesuai isi pesanan dan preferensi serta menyaring menu habis. Hit Rate@K dan Precision@K lebih tinggi daripada baseline popularitas."

Butir pertama, rekomendasi mengikuti isi pesanan. Komponen asosiasi memakai 9.577 aturan hasil penambangan itemset dari keranjang data latih, dan komponen paket grup memakai aturan yang sama untuk mengenali keranjang yang memicu paket. Kasus uji di `hasil_uji_repo.json` menunjukkan perilakunya. Keranjang berisi satu menu, Nasi, menghasilkan saran M03, D02, D04, M04, dan D01, dan kelima kalimat alasannya berbunyi "Sering dipesan bersama Nasi". Keranjang berisi dua minuman dan satu makanan menghasilkan saran M03, M04, M23, M05, M11 dengan alasan yang menyebut Es Teh Manis dan Es Teh Tawar, jadi isi keranjang memang dibaca. Keranjang kosong menghasilkan lima saran dengan alasan populer, dan 4 dari 5 menu favorit tetap muncul.

Butir kedua, rekomendasi mengikuti preferensi. Komponen kontekstual `preferensi` memberi nilai tambah bila tag menu beririsan dengan preferensi yang dikirim. Pada data sintetis ini komponen kontekstual tidak menyumbang kenaikan terukur. Ablasi pada lima lipatan dengan melepas bobot kontekstual memberi rata-rata selisih -0,000969, dihitung sebagai rata-rata lima nilai selisih pada tabel ablasi di README folder eksperimen, jadi empat lipatan naik tipis dan lipatan 3 turun tajam. Angka ablasi itu diagnostik, bukan angka resmi, karena bobotnya diubah setelah hasil protokol terlihat. Klaim yang berdiri hanya bahwa mekanisme preferensi ada, terpasang, dan teruji pada uji kontrak, sedangkan manfaat terukurnya pada data tanpa pola waktu praktis nol.

Butir ketiga, menyaring menu habis. Penyaringan berjalan di dua tempat dan keduanya perlu dibedakan. Pada jalur evaluasi, fungsi `saring_tersedia` membuang menu yang kolom `tersedia` bernilai `false` di snapshot. Pada data ini seluruh 53 menu bernilai `true`, sehingga penyaring aktif tetapi tidak mengubah apa pun. Menu bertanda `sering_habis`, yaitu M10 dan M11, sengaja tidak dibuang: tanda itu peluang, bukan status, dan membuangnya akan membuat perbandingan dengan baseline tidak adil karena M11 ada di daftar baseline. Pada jalur layanan, daftar kandidat diambil dari `menu_tersedia` di payload yang dikirim backend, sehingga menu yang ditandai habis hari itu tidak pernah masuk kandidat. Uji kontrak `test_recommend_hanya_dari_menu_tersedia_dan_bukan_isi_keranjang` menegakkan aturan itu, dan modul `rekomendasi_api.py` mencatat secara eksplisit bahwa fungsi snapshot tidak boleh dipakai di jalur endpoint karena alasan yang sama.

Butir keempat, Hit Rate@5 dan Precision@5 lebih tinggi daripada baseline popularitas. HR@5 0,795760 melawan 0,786563 dan P@5 0,229562 melawan 0,225891, keduanya pada rata-rata lima lipatan. Untuk P@5, selisih 0,003671 diuji dengan bootstrap berpasangan 10.000 kali dan memberi CI95 +0,001703 sampai +0,004950, tidak memuat nol. Angka bootstrap itu tercatat di README folder eksperimen, bukan di salah satu dari sembilan berkas JSON, sehingga tidak dapat dihitung ulang hanya dari berkas hasil.

## 12. Model pembanding pada lipatan yang sama

Pada lipatan yang sama, dua model pembanding memperoleh HR@5 lebih tinggi daripada hibrida. Angka ini sebanding karena dihitung pada lima lipatan dan protokol yang sama.

| Sistem | HR@5 rata-rata | P@5 rata-rata | Selisih HR@5 terhadap hibrida |
|---|---|---|---|
| B5 regresi logistik, parameter dipilih | 0,845710 | 0,251121 | -0,049951 |
| EASE, parameter dipilih | 0,845535 | 0,250296 | -0,049776 |
| B5 regresi logistik, parameter beku | 0,836566 | 0,241365 | -0,040806 |
| EASE, parameter beku | 0,845410 | 0,249546 | -0,049650 |
| Hibrida C1 | 0,795760 | 0,229562 | 0 |

Hibrida tetap dipakai meski kalah sekitar 0,050, dan alasannya ditulis sempit. Alasan yang tidak berdiri adalah klaim bahwa B5 tidak dapat memberi kalimat alasan: pada 1.517 kasus lipatan 1, B5 menjelaskan 96,2% sarannya lewat aturan asosiasi. Alasan yang masih berdiri hanya dua. Hibrida beralasan pada 99,9% saran berbanding 96,2% pada B5, dan B5 lebih sering jatuh ke teks generik, 1,2% berbanding 0,0%. Penggabungan nilai kedua sistem sudah diuji kasar pada lipatan 1 dan hasilnya merusak: B5 0,833883, gabungan 50/50 0,794331.

Ada satu catatan metodologis yang menguntungkan hibrida dan perlu disebut. Hibrida memilih bobot dari lipatan 1 sampai 4 lalu dilaporkan pada lipatan 1 sampai 5, sedangkan B5 dan EASE tidak punya keuntungan itu. Selisih 0,050 cukup jauh lebih besar dari dugaan keuntungan tersebut, tetapi arahnya tetap membuat angka hibrida sedikit optimistis.

## 13. Dua angka yang tidak boleh dibandingkan

`hasil_holdout.json` memuat catatan bahwa B5 tidak dihitung pada holdout data baru. Pada data versi pertama, B5 pernah mencapai HR@5 0,777070 melawan hibrida 0,631768. Angka itu tidak sebanding dengan tabel mana pun di dokumen ini karena tiga sebab sekaligus: berasal dari 99 hari data lain, memakai ambang dapur 13, dan dibangun dari 23.285 aturan. Ambang dapur dan jumlah aturan yang berbeda berarti keduanya bukan sistem yang sama, dan rentang hari yang berbeda berarti keduanya tidak diuji pada populasi yang sama.

Konsekuensinya, angka 0,777070 dan 0,631768 tidak boleh dipakai untuk menyimpulkan kemajuan maupun kemunduran. Satu-satunya perbandingan B5 yang sah terhadap hibrida adalah tabel di bagian 12, yang dihitung pada 102 hari pengembangan yang sama dengan lima lipatan yang sama.

## 14. Batas dan hal yang belum diputuskan

- Data pesanan sintetis tidak punya pola waktu. Komponen kontekstual yang dirancang untuk jam sibuk dan akhir pekan tidak dapat dibuktikan manfaatnya pada data ini, dan ablasi menunjukkan manfaatnya mendekati nol.
- Apakah hibrida akan lebih cocok pada data pesanan yang punya pola jam dan hari, misalnya data warung sungguhan, belum diukur sama sekali. Data sintetis tidak dapat menguatkan atau membantah dugaan itu.
- Selisih HR@5 atas baseline popularitas hanya 0,009196 pada lima lipatan dan 0,005750 pada holdout. Keunggulan itu nyata secara statistik tetapi kecil secara praktis.
- P@5 kalah di lipatan 4 sebesar 0,000125, sehingga klaim menang di semua lipatan hanya berlaku untuk HR@5.
- Pemilihan model rekomendasi yang dipakai produksi bukan keputusan statistik murni. B5 dan EASE lebih tinggi sekitar 0,050, dan alasan memilih hibrida bergantung pada kebutuhan kalimat alasan serta rencana pemakaian data yang punya pola waktu. Keputusan itu belum ditinjau ulang bersama pemilik produk.
