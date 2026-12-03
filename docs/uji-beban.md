# Uji Beban Sumping.ai

> Penanggung jawab: Juanda Sitorus · Skrip: [`api/scripts/uji-beban.mjs`](../api/scripts/uji-beban.mjs)
> Status: **latihan di laptop selesai (29 Nov 2026)**. Angka untuk laporan diambil setelah deploy, dari server Azure.

## Yang diukur

1. **Pesanan tampil di Kitchen Display kurang dari 5 detik** (target Project Plan): dari pelanggan menekan
   "Pesan" sampai kartu muncul di layar dapur yang tersambung lewat Socket.IO.
2. **Waktu jawab setiap langkah API** (50%, 95%, 99%, paling lama) dan kode jawabannya (ada error atau tidak).
3. **Kapasitas server**: sampai berapa pesanan serentak masih di bawah 5 detik.

Skrip berpura-pura menjadi banyak HP pelanggan dan staf yang memakai API dan Socket.IO sungguhan, dengan alur
restoran lengkap: tamu didudukkan → HP pelanggan membuka halaman kunjungan dan tersambung real-time → pesan dari QR
meja → dapur menandai dimasak lalu siap saji → waiters menyajikan → tagihan → bayar QRIS (simulasi) → survei →
kasir menyelesaikan kunjungan → meja dibersihkan.

## Skenario

| Skenario | Isi | Gunanya |
|---|---|---|
| **A. Hari ramai** | 175 grup (±700 orang, angka PIC untuk akhir pekan) datang tersebar dengan puncak di tengah, bergantian di 27 meja, 1–2 pesanan per grup, HP memuat ulang halaman tiap 10 detik. Bawaan dipadatkan menjadi 15 menit (`--grup`, `--menit`) | Angka utama laporan |
| **B. Puncak serentak** | 27 meja terisi, 27 HP kunjungan + 50 HP antrean memuat ulang tiap 2 detik, lalu **27 meja memesan di detik yang sama** | Kondisi terburuk jam makan siang |
| **C. Cari batas** | Pesanan serentak 27 → 54 → 135 → 270 (lewat waiters, tanpa batas 5 pesanan per meja). Berhenti kalau 95% kartu > 5 detik atau gagal > 1% | Kapasitas server |

Catatan cara uji:
- Data uji terpisah: meja `LT01–LT27`, menu `Uji LT …`, akun `lt_*` (password acak), 50 antrean HP `62899988…`.
  Meja asli dan data demo tidak tersentuh; semuanya dihapus dengan `bersihkan`.
- Pesanan QR mengikuti batas server **5 pesanan / 5 menit per meja**; lewat batas itu dicatat lewat waiters, seperti
  di restoran sungguhan.
- Survei dikirim **tanpa komentar**, sehingga tidak memakai kuota layanan AI (Groq).
- Antrean disiapkan langsung di database, karena batas "5 daftar / 10 menit per perangkat" (bukti batas bekerja)
  akan menolak skrip yang semua kirimannya dari satu komputer.

## Cara menjalankan

### Di laptop

```bash
cd api
npm run dev                                   # terminal 1: backend
npm run uji-beban -- siapkan                  # terminal 2
npm run uji-beban -- jalankan B               # ±30 detik
npm run uji-beban -- jalankan C               # ±1 menit
npm run uji-beban -- jalankan A               # ±20 menit (versi singkat: --grup 40 --menit 2)
npm run uji-beban -- bersihkan
```

Hasil setiap skenario tersimpan di `api/scripts/hasil/` (tidak di-commit).

### Di server Azure (angka untuk laporan)

Database server tidak terbuka ke internet, jadi `siapkan` dan `bersihkan` dijalankan **di server** lewat container
Node sementara di jaringan Docker yang sama, sedangkan `jalankan` dari **laptop lewat internet**, seperti HP
pelanggan sungguhan. Jangan dijalankan saat server dipakai demo.

```bash
# Di server, dari folder repo (POSTGRES_PASSWORD dari .env.production)
docker run --rm --network sumping-prod_default -v "$PWD/api":/app -w /app \
  -e DATABASE_URL="postgres://sumping:<POSTGRES_PASSWORD>@db:5432/sumping" \
  node:22-alpine sh -c "npm ci --silent && node scripts/uji-beban.mjs siapkan"
```

Salin `api/scripts/.uji-beban-data.json` dari server ke laptop (folder `api/scripts/`), lalu di laptop:

```bash
cd api
BASE=https://<DOMAIN>/api/v1 npm run uji-beban -- jalankan B
BASE=https://<DOMAIN>/api/v1 npm run uji-beban -- jalankan C
BASE=https://<DOMAIN>/api/v1 npm run uji-beban -- jalankan A
```

Selama tes, catat CPU dan RAM di server: `docker stats --no-stream` (jalankan beberapa kali). Setelah selesai,
jalankan perintah `docker run …` yang sama dengan `bersihkan`, lalu hapus `.uji-beban-data.json` di laptop.

## Hasil latihan di laptop (29 November 2026)

Laptop AMD Ryzen 7 7735HS (16 thread), RAM 15 GB, backend + PostgreSQL di laptop yang sama, tanpa layanan AI.
**Bukan angka server**; dipakai untuk memastikan skrip dan alurnya benar.

### Pesanan sampai di Kitchen Display

| Skenario | Pesanan | 50% | 95% | Paling lama | < 5 detik | Error |
|---|---|---|---|---|---|---|
| A (versi singkat: 40 grup dalam 2 menit) | 68 | 19 ms | 25 ms | 34 ms | 100% | 0 |
| B (27 meja serentak + 77 HP memantau) | 27 | 122 ms | 144 ms | 144 ms | 100% | 0 |
| C (sampai 270 pesanan serentak) | 486 | 645 ms | 1.278 ms | 1.471 ms | 100% | 0 |

### Cari batas (skenario C)

| Pesanan serentak | 95% kartu sampai dalam |
|---|---|
| 27 (semua meja) | 141 ms |
| 54 | 297 ms |
| 135 | 654 ms |
| 270 (10× puncak) | 1.320 ms |

Semua tingkat di bawah 5 detik dan tanpa error, jadi batasnya belum tercapai di laptop.

### Langkah paling lambat (skenario B, saat 77 HP memantau)

| Langkah | 95% |
|---|---|
| HP: status antrean (menghitung posisi dan estimasi) | 476 ms |
| Minta tagihan | 445 ms |
| HP: buka menu | 308 ms |

Seluruh 1.200+ permintaan di skenario B dan 1.500+ di skenario C dijawab tanpa error (semua 200/201).

## Hasil di server Azure

_Diisi setelah deploy: tabel yang sama untuk skenario A (penuh, 175 grup), B, dan C, ditambah CPU dan RAM dari
`docker stats`._
