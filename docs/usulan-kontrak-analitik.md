# Usulan Kontrak Analitik: Endpoint dan Berkas Unggahan

Dokumen ini menjelaskan tiga endpoint analitik yang **sudah berlaku** dan satu endpoint
ringkasan yang **masih usulan**. Rujukan yang mengikat tetap `docs/kontrak-api.md`
bagian K. Bila dokumen ini berbeda dari kontrak, kontrak yang menang.

Dokumen ini dirujuk oleh `docs/metrik-dashboard.md` baris 9.

## 1. Cara membaca dokumen ini

Setiap bagian diberi penanda di judulnya.

| Penanda | Arti |
|---|---|
| SUDAH ADA | Perilaku kode yang ada di repo sekarang, bisa diperiksa di berkas yang disebut |
| USULAN | Belum ada kodenya, bentuk jawaban sudah diputuskan, pelaksanaannya belum |

Berkas yang diperiksa: `api/src/routes/analitik.routes.js`,
`api/src/services/analitik.service.js`, `api/src/db/migrations/007_analitik_impor.js`,
`api/src/middlewares/terima-berkas.js`, `api/src/middlewares/izinkan-peran.js`,
`api/src/utils/tanggal.js`.

## 2. Aturan yang berlaku untuk ketiga endpoint

**Peran.** Ketiganya memakai `aksesStaf()` tanpa argumen. Menurut komentar
`api/src/middlewares/izinkan-peran.js` baris 11, bentuk itu berarti **manager saja**.
Peran lain yang sudah login mendapat 403, yang belum login mendapat 401.

**Bentuk jawaban.** Mengikuti `docs/kontrak-api.md` bagian 1: `{ "status": "success",
"data": ... }` untuk berhasil, dan `{ "status": "fail", "message": ..., "errors": [...] }`
untuk gagal. `errors` hanya ada bila kesalahannya per field.

**Awalan alamat.** `/api/v1` seperti seluruh endpoint lain. Di bawah ini ditulis tanpa
awalan itu, sama seperti kontrak.

## 3. `POST /analytics/upload` (SUDAH ADA)

Mengunggah satu berkas CSV berisi catatan penjualan lama.

**Parameter.** `multipart/form-data`, berkas di field `berkas`, ekstensi wajib `.csv`.
Tidak ada parameter query. Batas ukuran 5 MB, diperiksa middleware `terimaBerkas`
(`api/src/routes/analitik.routes.js` baris 21).

**Status berhasil.** **201**, bukan 200 (`analitik.routes.js` baris 24). Ini berbeda dari
kebanyakan endpoint tulis lain di repo, jadi jangan tertukar saat menulis uji.

**Bentuk jawaban.**

```json
{
  "status": "success",
  "data": {
    "id": 3,
    "berkas": "januari-2026.csv",
    "baris_diterima": 1238,
    "baris_ditolak": 2,
    "baris_dilewati": 38,
    "tanggal_diterima": ["2026-01-01", "2026-01-02"],
    "tanggal_diganti": ["2026-01-02"],
    "tanggal_dilewati": ["2026-01-20"],
    "kesalahan_total": 2,
    "kesalahan": [{ "baris": 17, "pesan": "Tanggal tidak valid, format YYYY-MM-DD, contoh 2026-01-03" }],
    "peringatan_total": 1,
    "peringatan": ["Menu \"Kopi Lama\" tidak ada di daftar menu sekarang, tetap disimpan (5 baris)"]
  }
}
```

Arti tiap field ada di `docs/kontrak-api.md` bagian K, tabel setelah contoh jawaban.
Ringkasnya: `baris_diterima` tersimpan, `baris_ditolak` salah, `baris_dilewati` benar
tetapi tidak disimpan karena tanggalnya bermasalah. `kesalahan` dan `peringatan` dipotong
50 butir (`MAKS_DAFTAR` di `analitik.service.js` baris 21), jumlah sebenarnya ada di
`*_total`.

**Kode galat.**

| Kode | Kapan | Sumber pesan |
|---|---|---|
| 400 | Bukan `multipart/form-data` | `terima-berkas.js` baris 23 |
| 400 | Berkas tidak ada di field `berkas` | `terima-berkas.js` baris 33 |
| 400 | Lebih dari satu berkas, atau field salah nama | `terima-berkas.js` baris 29 |
| 400 | Berkas berukuran 0 byte | `terima-berkas.js` baris 38 |
| 400 | Kolom wajib tidak lengkap | `analitik.service.js` baris 86 |
| 400 | CSV tidak bisa dibaca | `analitik.service.js` baris 80 |
| 400 | CSV kosong, atau tidak berisi baris data | `analitik.service.js` baris 82 dan 97 |
| 400 | Lebih dari 50.000 baris data | `analitik.service.js` baris 98 |
| 400 | Berisi karakter NUL, biasanya berkas UTF-16 dari Excel | `analitik.service.js` baris 65 |
| 400 | Tidak ada satu pun baris yang bisa diterima | `analitik.service.js` baris 229 |
| 401 | Belum login, atau token kedaluwarsa | `izinkan-peran.js` baris 34 |
| 403 | Sudah login, peran bukan manager | `izinkan-peran.js` baris 29 |
| 413 | Berkas lebih dari 5 MB | `terima-berkas.js` baris 27 |
| 415 | Ekstensi bukan `.csv` | `terima-berkas.js` baris 36 |

Berkas yang seluruh barisnya ditolak tidak meninggalkan jejak: tidak ada baris baru di
`analytics_imports`, karena `analitik.service.js` baris 229 melempar galat sebelum
transaksi dimulai.

## 4. `GET /analytics/uploads` (SUDAH ADA)

Daftar berkas yang pernah diunggah, terbaru lebih dulu.

**Parameter.**

| Nama | Aturan | Bawaan |
|---|---|---|
| `page` | bilangan bulat 1 sampai 10.000 | 1 |
| `limit` | bilangan bulat 1 sampai 100 | 20 |

Skema ada di `analitik.routes.js` baris 28 sampai 31. Hasil validasi dibaca dari
`req.validatedQuery`, **bukan** `req.query` (`analitik.routes.js` baris 34). Ini berlaku
untuk semua endpoint analitik, karena `api/src/middlewares/validate.js` menyimpan hasil
validasi query di situ.

**Bentuk jawaban.**

```json
{
  "status": "success",
  "data": {
    "items": [
      {
        "id": 3, "berkas": "januari-2026.csv", "diunggah_oleh": "Demo Manager",
        "waktu_unggah": "2026-11-27T08:15:00.000Z",
        "baris_diterima": 1238, "baris_ditolak": 2,
        "periode_mulai": "2026-01-01", "periode_selesai": "2026-01-31",
        "jumlah_baris": 1238, "tanggal_terisi": 30
      }
    ],
    "meta": { "page": 1, "limit": 20, "total": 4 }
  }
}
```

Dua pasang angka yang mirip dan mudah tertukar:

- `baris_diterima` dan `baris_ditolak` adalah hasil **saat diunggah**. Tidak pernah
  berubah.
- `jumlah_baris` dan `tanggal_terisi` dihitung **sekarang** (`analitik.service.js` baris
  307 sampai 335). Kalau tanggal dari berkas itu sudah diganti unggahan lain, angkanya
  berkurang, bisa sampai 0. Riwayat unggahannya tetap ada.

`diunggah_oleh` bernilai `null` bila akun pengunggah sudah dihapus
(`007_analitik_impor.js` baris 24, `onDelete('SET NULL')`).

**Kode galat.** 400 bila `page` atau `limit` di luar batas, 401 bila belum login, 403 bila
peran bukan manager. Tidak ada 404: daftar kosong dijawab 200 dengan `items: []`.

## 5. `GET /analytics/uploads/:id` (SUDAH ADA)

Satu unggahan ditambah rincian per tanggal.

**Parameter.**

| Nama | Letak | Aturan | Bawaan |
|---|---|---|---|
| `id` | path | bilangan bulat positif | wajib |
| `dari` | query | tanggal `YYYY-MM-DD` yang benar-benar ada di kalender | kosong |
| `sampai` | query | sama dengan `dari` | kosong |
| `page` | query | bilangan bulat 1 sampai 10.000 | 1 |
| `limit` | query | bilangan bulat 1 sampai 366 | 30 |

Skema tanggal memakai `skemaTanggal` dari `api/src/utils/tanggal.js` baris 16. Skema itu
memeriksa tanggalnya benar-benar ada di kalender, bukan hanya polanya benar, sehingga
`2026-02-30` ditolak 400 dan bukan 500 dari PostgreSQL.

**Bentuk jawaban.**

```json
{
  "status": "success",
  "data": {
    "id": 3, "berkas": "januari-2026.csv",
    "tanggal": [
      { "tanggal": "2026-01-01", "jumlah_baris": 41, "total_porsi": 236, "total_penjualan": 6125000 }
    ],
    "meta": { "page": 1, "limit": 30, "total": 30 }
  }
}
```

Field tingkat atas sama dengan satu butir di daftar unggahan. `meta.total` adalah jumlah
**tanggal**, bukan jumlah baris. `total_penjualan` dihitung sebagai
`sum(jumlah::bigint * harga_satuan)` (`analitik.service.js` baris 375). Cast `bigint`
dipasang **sebelum** perkalian karena satu baris bisa bernilai 10 pangkat 10, sedangkan
`integer` PostgreSQL berhenti di 2,1 x 10 pangkat 9.

**Kode galat.**

| Kode | Kapan |
|---|---|
| 400 | `id` bukan bilangan bulat positif (`analitik.routes.js` baris 47) |
| 400 | `dari` atau `sampai` bukan tanggal yang ada |
| 400 | `dari` setelah `sampai` (`analitik.routes.js` baris 51) |
| 400 | `limit` lebih dari 366, atau `page` di luar batas |
| 401 | belum login |
| 403 | peran bukan manager |
| 404 | `id` tidak ada, pesan `Data upload tidak ditemukan` (`analitik.service.js` baris 358) |

## 6. Aturan berkas unggahan (SUDAH ADA)

### 6.1 Lima kolom wajib

Daftarnya ada di `analitik.service.js` baris 22, nama variabelnya `KOLOM_WAJIB`.

| Kolom | Aturan | Tempat pemeriksaan |
|---|---|---|
| `tanggal` | `YYYY-MM-DD`, tidak setelah hari ini, tidak lebih dari 24 bulan ke belakang | `analitik.service.js` baris 125 sampai 127 |
| `nama_menu` | wajib, paling panjang 100 karakter, dicocokkan tanpa beda huruf besar-kecil | baris 130 sampai 132 |
| `nama_varian` | paling panjang 50 karakter, boleh kosong bila menu punya varian `Reguler` | baris 133 sampai 152 |
| `jumlah` | bilangan bulat 1 sampai 10.000 | baris 154, batas di baris 23 |
| `harga_satuan` | bilangan bulat 1 sampai 1.000.000, tanpa titik atau koma | baris 156, batas di baris 24 |

Baris pertama wajib berisi judul kolom. Urutan kolom bebas, kolom tambahan diabaikan,
huruf besar-kecil judul diabaikan, pemisah boleh koma atau titik koma. Pemisah dipilih
dari baris judul (`analitik.service.js` baris 52 sampai 55) karena Excel berbahasa
Indonesia menyimpan CSV dengan titik koma.

Menu yang tidak dikenal katalog tetap disimpan dengan `menu_variant_id` kosong, dan
manager menerima satu peringatan per nama menu (`analitik.service.js` baris 236 sampai
243). `007_analitik_impor.js` baris 51 sampai 52 menjelaskan alasan kolom itu boleh kosong:
data lama harus tetap terbaca walau menu sudah berganti.

### 6.2 Batas berkas

| Batas | Nilai | Tempat |
|---|---|---|
| Ukuran berkas | 5 MB, yaitu 5 x 1024 x 1024 byte | `analitik.service.js` baris 19, `MAKS_BYTE_BERKAS` |
| Baris data | 50.000 | `analitik.service.js` baris 20, `MAKS_BARIS` |

Angka 50.000 dipilih dengan hitungan di komentar baris 20: 58 ukuran menu dikali 730 hari
sama dengan 42.340 baris, sehingga 24 bulan data masih muat dalam satu berkas.

### 6.3 Baris ganda ditolak semua

Kunci gandanya adalah gabungan `tanggal`, `nama_menu`, dan `nama_varian` setelah dirapikan
dan dihuruf-kecilkan (`analitik.service.js` baris 205). Bila satu kunci muncul lebih dari
sekali, **seluruh** baris dengan kunci itu ditolak, bukan hanya yang kedua. Alasannya ada
di komentar baris 202: harganya bisa berbeda, jadi tidak bisa ditebak mana yang benar.
Pesan yang muncul menyebut semua nomor barisnya.

Database menjaga hal yang sama lewat indeks unik pada
`(tanggal, lower(nama_menu), lower(nama_varian))` di `007_analitik_impor.js` baris 66
sampai 69, sehingga pemeriksaan di kode bukan satu-satunya penjaga.

### 6.4 Tanggal yang punya baris salah dilewati seluruhnya

Bila satu tanggal punya minimal satu baris salah, tanggal itu tidak disimpan sama sekali
dan data lamanya tetap utuh (`analitik.service.js` baris 224). Tanggalnya masuk ke
`tanggal_dilewati`, baris benarnya masuk hitungan `baris_dilewati`. Unggah ulang tanggal
yang sama mengganti data tanggal itu, bukan menambah.

Tidak ada endpoint hapus. Salah unggah diperbaiki dengan mengunggah ulang tanggal yang
sama.

## 7. `GET /analytics/ringkasan` (USULAN)

**Status: belum ada.** Tidak ada route, service, atau uji untuk endpoint ini. Pencarian
kata `ringkasan` di `api/src/routes/analitik.routes.js` dan
`api/src/services/analitik.service.js` tidak menemukan apa pun.

### 7.1 Alasan endpoint ini diusulkan

`GET /analytics/uploads/:id` mengembalikan rincian **per tanggal** saja
(`analitik.service.js` baris 377, `groupBy('tanggal')`). Pertanyaan "menu apa yang paling
laku dari catatan yang saya unggah" tidak bisa dijawab dari bentuk jawaban itu tanpa
menjumlah ulang di luar aplikasi. Endpoint ringkasan menutup celah itu.

### 7.2 Bentuk yang diputuskan

```
GET /api/v1/analytics/ringkasan?dari=YYYY-MM-DD&sampai=YYYY-MM-DD
Akses: aksesStaf(), yaitu manager saja
```

Kedua parameter opsional. Bila tidak diisi, dipakai 30 hari terakhir.

Bentuk jawaban, persis seperti ini:

```json
{
  "status": "success",
  "data": {
    "dari": "2026-11-01",
    "sampai": "2026-11-30",
    "total_baris": 7139,
    "total_porsi": 39117,
    "total_pendapatan": 1523840000,
    "jumlah_menu": 53,
    "menu_teratas": [
      { "nama_menu": "Nasi", "porsi": 2870, "pendapatan": 14350000 }
    ],
    "tren": [
      { "tanggal": "2026-11-01", "porsi": 1204 }
    ]
  }
}
```

### 7.3 Arti tiap field

| Field | Arti | Sumber |
|---|---|---|
| `dari`, `sampai` | rentang yang benar-benar dipakai, dikembalikan apa adanya | parameter, atau bawaan 30 hari |
| `total_baris` | jumlah baris `analytics_rows` pada rentang itu | tabel `analytics_rows` |
| `total_porsi` | jumlah seluruh `jumlah` pada rentang itu | `sum(jumlah)` |
| `total_pendapatan` | jumlah `jumlah` dikali `harga_satuan`, dalam rupiah | `sum(jumlah::bigint * harga_satuan)` |
| `jumlah_menu` | banyaknya nama menu berbeda pada rentang itu | `count(distinct nama_menu)` |
| `menu_teratas` | 10 menu teratas urut porsi menurun | `group by nama_menu` |
| `tren` | porsi per tanggal, urut tanggal naik | `group by tanggal` |

Tiga aturan yang menyertai bentuk di atas:

1. `menu_teratas` berisi paling banyak 10 baris, urut `porsi` menurun.
2. `tren` urut `tanggal` menaik.
3. Bila tidak ada data pada rentang itu, jawabannya tetap 200 dengan angka 0 dan larik
   kosong. Jangan melempar galat.

`total_porsi` dan `total_pendapatan` adalah total **seluruh** baris pada rentang itu, bukan
jumlah 10 baris yang ditampilkan di `menu_teratas`.

### 7.4 Yang belum diputuskan pada endpoint ini

Bentuk jawaban di atas sudah final. Yang belum ada jawabannya:

- Pemutus urutan bila dua menu punya porsi sama. Tanpa pemutus, urutan bisa bertukar antar
  pemanggilan dan uji yang membandingkan urutan gagal acak.
- Apakah perlu parameter `kategori` untuk menyaring makanan, minuman, cemilan,
  aneka_gorengan, atau sambel. Tanpa parameter itu, Nasi selalu peringkat satu karena ia
  pendamping di hampir setiap bon.
- Kode galat bila `dari` setelah `sampai`. Endpoint rincian yang sudah ada memakai 400
  dengan pesan `dari tidak boleh setelah sampai`, dan sebaiknya disamakan.

## 8. Yang belum ditangani

**Rincian unggahan hanya mengelompokkan per tanggal, belum per menu.** Ini fakta dari
`api/src/services/analitik.service.js` baris 377: kueri rincian memakai `groupBy('tanggal')`
dan tidak punya agregasi per menu sama sekali. Akibatnya manager tidak bisa melihat, dari
satu unggahan, menu mana yang menyumbang porsi terbanyak pada rentang tanggal tertentu.
Endpoint ringkasan di bagian 7 dirancang untuk menutup celah ini, tetapi sampai dokumen ini
ditulis kodenya belum ada.

Dua hal lain yang juga belum ada:

- **Tidak ada cara menghapus unggahan.** Riwayat di `analytics_imports` tidak pernah
  dihapus, dan `analytics_rows` hanya bisa diganti lewat unggah ulang tanggal yang sama.
  Berkas yang salah total tetap meninggalkan satu baris riwayat.
- **Tidak ada penanda menu tidak dikenal di jawaban rincian.** Peringatan hanya muncul
  sekali, saat unggah. Setelah itu, baris dengan `menu_variant_id` kosong tidak bisa
  dibedakan dari baris biasa lewat endpoint yang ada.

## 9. Contoh berkas untuk menguji

Repo sudah menyediakan dua berkas contoh di `docs/contoh/`:

| Berkas | Isi | Kegunaan |
|---|---|---|
| `analitik_contoh.csv` | 1.554 baris data, 27 tanggal, 1 November sampai 27 November 2026, 53 nama menu | uji jalur berhasil |
| `analitik_rusak.csv` | 7 baris data, semuanya salah atau ganda | uji penolakan per baris |

Angka yang bisa dipakai sebagai pembanding untuk `analitik_contoh.csv`, dihitung langsung
dari berkasnya: `total_baris` 1.554, `total_porsi` 37.439, `total_pendapatan` 660.667.500,
`jumlah_menu` 53. Menu dengan porsi terbanyak adalah Nasi, 9.736 porsi.

Pada `analitik_rusak.csv` ada 7 baris data dan semuanya bertanggal 27 Juli 2026. Rincian
perilakunya, diperiksa satu per satu terhadap aturan di bagian 6:

- Empat baris salah sendiri: format tanggal `27/07/2026`, jumlah 0, harga satuan -1000, dan
  nama menu kosong. Keempatnya masuk `kesalahan`.
- Dua baris bertabrakan pada kunci yang sama, Air Mineral Reguler, sehingga keduanya
  ditolak sebagai data ganda.
- Satu baris tersisa yang formatnya benar, Ayam Goreng Bawang. Baris ini tetap dilewati
  karena tanggalnya sudah bermasalah.

Tidak ada yang tersimpan, sehingga berkas ini dijawab **400** dengan pesan
`Tidak ada baris yang bisa diterima`, dan tidak ada catatan unggahan yang dibuat.
