# Eksperimen Rekomendasi Menu: Hibrida

Snapshot eksperimen latih ulang model rekomendasi menu yang dipakai jalur
inferensi `ml/service/app/rekomendasi/`. Artefaknya `ml/models/hibrida_c1.joblib`.

## Hasil

Lima lipatan berurutan pada 102 hari pengembangan, holdout 18 hari dibuka sekali.

| Sistem | HR@5 | P@5 |
|---|---|---|
| B1 popularitas | 0,786563 | 0,225891 |
| **Hibrida C1** | **0,795760** | **0,229562** |
| B5 regresi logistik | 0,845710 | 0,252076 |
| EASE | 0,845535 | 0,251510 |

Hibrida menang atas B1 pada 5 dari 5 lipatan untuk HR@5, selisih +0,009196,
CI95 [+0,005644, +0,012228]. Holdout: hibrida 0,792473 melawan B1 0,786722.

Untuk Precision@5, hibrida unggul pada rata-rata lima lipatan (0,229562 melawan
0,225891) dengan selisih +0,003671, tetapi kalah di lipatan 4 sebesar -0,000125.
Bootstrap berpasangan 10.000 kali memberi CI95 [+0,001703, +0,004950], tidak
memuat nol, jadi selisihnya nyata meski satu lipatan kalah. Klaim "menang di
semua lipatan" hanya berlaku untuk HR@5, bukan untuk P@5.

## Mengapa Model Ini Dipakai Meski Kalah Akurasi

B5 dan EASE lebih tinggi sekitar 0,050. Model ini tetap dipakai karena alasan
produk, dan alasannya ditulis sempit, bukan mutlak.

Sebelumnya alasan yang dipakai adalah "B5 tidak bisa memberi kalimat alasan".
Klaim itu **tidak berdiri** setelah diuji. Klasifikasi cabang `teks_alasan` pada
1.517 kasus lipatan 1 memberi:

| Cabang alasan | Hibrida | B5 |
|---|---|---|
| aturan asosiasi | 7.580 (99,9%) | 7.297 (96,2%) |
| paket grup | 0 | 68 (0,9%) |
| cepat saji | 2 | 127 (1,7%) |
| andalan | 1 | 1 |
| generik | 2 (0,0%) | 92 (1,2%) |

Jadi B5 mampu menjelaskan 96,2% sarannya lewat aturan asosiasi. Alasan yang
masih berdiri hanya yang lebih sempit ini: hibrida beralasan pada 99,9% saran
berbanding 96,2%, dan B5 lebih sering jatuh ke teks generik (1,2% berbanding
0,0%).

Pembanding lain: irisan saran top-5 kedua sistem rata 3,54 dari 5 (70,9%), dan
tidak ada satu kasus pun yang irisannya nol. Menggabung nilai kedua sistem sudah
diuji kasar pada lipatan 1 dan hasilnya merusak: B5 0,833883, gabungan 50/50
0,794331. Penggabungan tidak menambah informasi, hanya menengahi dua pendapat
yang sebagian besar sama.

## Batas Keberlakuan: Data Tanpa Pola Waktu

Ini keterangan yang harus ikut disebut setiap kali angka di atas dikutip.

Data pesanan sintetis memilih jenis menu dengan peluang tetap yang tidak berubah
menurut jam, hari, atau keramaian. `jumlah_orang` hanya memengaruhi porsi, bukan
jenis menu. Satu-satunya pola yang ditanam eksplisit adalah asosiasi antar menu.

Ablasi komponen kontekstual, dijalankan sebagai diagnostik pada kelima lipatan
dengan melepas bobot kontekstual (0,25 menjadi 0) lalu menaikkan bobot asosiasi:

| Lipatan | Protokol | Tanpa kontekstual | Selisih |
|---|---|---|---|
| 1 | 0,787739 | 0,789057 | +0,001318 |
| 2 | 0,812461 | 0,813084 | +0,000623 |
| 3 | 0,810415 | 0,800468 | -0,009947 |
| 4 | 0,788882 | 0,790131 | +0,001249 |
| 5 | 0,806122 | 0,808036 | +0,001913 |

Melepas komponen kontekstual menaikkan HR@5 di 4 dari 5 lipatan, tetapi
menurunkannya tajam di lipatan 3. Rata-rata selisihnya -0,000969, jadi komponen
itu praktis tidak menyumbang apa pun pada data ini. Angka ini diagnostik, bukan
angka resmi laporan, karena bobotnya diubah setelah hasil protokol terlihat.

**Kesimpulan yang sah:** pada data tanpa pola waktu, komponen kontekstual tidak
berguna dan hibrida hanya unggul 0,009 atas B1.

**Yang belum diuji dan tidak boleh diklaim:** apakah hibrida akan lebih cocok
pada data pesanan yang punya pola jam dan hari, misalnya data warung sungguhan.
Hipotesis itu masuk akal karena komponen kontekstual memang dirancang untuk pola
seperti itu, tetapi **belum diukur sama sekali**. Data sintetis tidak bisa
menguatkan atau membantahnya. Menyebutnya sebagai keunggulan yang sudah terbukti
adalah klaim tanpa dasar.

## Struktur

```
rekomendasi-hibrida-20261205/
├── run_config.json   protokol beku: lipatan, seed, parameter, bobot
├── skrip/            skrip yang dijalankan, urut sesuai tabel di bawah
├── modul/            modul pipeline yang diimpor skrip
├── hasil/            keluaran JSON setiap skrip
└── data/             tidak masuk repo, dibuat ulang (lihat bawah)
```

## Menjalankan Ulang

Butuh Python 3.12 dengan numpy, pandas, scipy, scikit-learn, joblib. Tidak ada
dependensi lain dan tidak ada unduhan.

Jalankan dari folder ini:

```
python skrip/adaptasi_data.py     # membuat data/ dari ml/data/sintetis
python skrip/gerbang_data.py      # harus cetak GERBANG DATA LULUS
python skrip/uji_id_teks.py       # harus cetak LULUS
python skrip/jalankan_baseline.py # B1 dan B3
python skrip/jalankan_hibrida.py  # lima lipatan
python skrip/sapu_bobot.py        # 26 kombinasi bobot
python skrip/sapu_param.py        # 9 kombinasi parameter
python skrip/jalankan_final.py    # menulis ml/models/hibrida_c1.joblib
python skrip/jalankan_holdout.py  # holdout, sekali saja
python skrip/uji_repo.py          # uji jalur layanan ml/service
python skrip/adu_model.py         # B5 dan EASE, parameter beku
python skrip/adu_model_cv.py      # B5 dan EASE, parameter dipilih
```

`data/` tidak disimpan karena 3,5 MB dan seluruhnya turunan dari
`ml/data/sintetis`. `skrip/adaptasi_data.py` membuatnya dalam hitungan detik.

`skrip/jalankan_final.py` menulis artefak langsung ke `ml/models/`, tempat
`ml/service/app/routers/prediktif.py` membacanya lewat
`MODEL_DIR = parents[3] / "models"`.

## Susunan Modul

Semua modul pipeline dikumpulkan di `modul/` supaya satu folder. Aslinya
tersebar di tiga folder terpisah. Akibatnya empat jalur disesuaikan:

1. `sys.path` di skrip menunjuk `modul/`.
2. `W` di skrip menunjuk akar eksperimen, karena `run_config.json` dan `hasil/`
   ada di akar.
3. `modul/muat.py` memakai `DIR_DATA = AKAR.parent / "data"`, karena modul kini
   satu tingkat di bawah `data/`.
4. `skrip/uji_repo.py` menghitung jalur repo dari letak berkas, tidak absolut.

Tidak ada logika model yang diubah. `skrip/uji_repo.py` dijalankan dari lokasi
baru menghasilkan lima saran yang sama untuk empat kasus uji.

Lima dari 18 modul juga ada di `ml/service/app/rekomendasi/`. Tiga di antaranya
byte-identik: `aturan.py`, `kontekstual.py`, `kontekstual_v2.py`. Dua berbeda
sengaja: `muat.py` karena `DIR_DATA`-nya diarahkan ke `data/` eksperimen, dan
`hibrida_v2.py` karena `BOBOT_BAKU` di sini 0,2/0,6/0,2 sedangkan layanan
0,2/0,4/0,2. Nilai itu hanya dipakai bila model tidak menyebut bobotnya sendiri,
dan artefak ini menyebut 0,25/0,50/0,25, jadi angka di `hasil/` tidak
terpengaruh. Salinan disengaja supaya eksperimen bisa diulang persis walau kode
layanan berubah. Bila aturan P1 berubah di layanan, angka di `hasil/` tidak lagi
menggambarkan perilaku layanan dan eksperimen perlu diulang.

## Batasan

- Data pesanan sintetis tidak punya pola waktu. Rinciannya di bagian Batas
  Keberlakuan di atas, termasuk ablasi komponen kontekstual.
- C untuk B5 terpilih 0,1 pada kelima lipatan, batas bawah grid. Lambda EASE
  terpilih 10 pada satu lipatan, juga batas bawah grid. Angka B5 dan EASE
  kemungkinan masih di bawah potensinya.
- Hibrida memilih bobot dari lipatan 1 sampai 4 lalu dilaporkan pada lipatan 1
  sampai 5, sehingga angkanya sedikit optimistis. B5 dan EASE tidak punya
  keuntungan ini.
- Holdout hanya dipakai menghitung hibrida dan B1. B5 dan EASE tidak dihitung
  di sana karena holdout tidak boleh dipakai memilih model.
- Latensi `recommend()` pada artefak ini punya lima pengukuran di mesin yang
  sama: 3,453 ms (cache dingin), 1,187 ms, 1,940 ms (saat sapuan berjalan
  bersamaan), 1,006 ms, dan 1,058 ms. Sebaran lebih dari tiga kali lipat ini
  berasal dari keadaan mesin, bukan dari kode. Ukur ulang di lingkungan
  penyajian sebelum mengutip satu angka sebagai hasil uji beban.
