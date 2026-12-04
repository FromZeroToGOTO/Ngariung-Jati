# Fixture validasi 15 aturan

Satu folder satu pelanggaran. Setiap folder berisi lima berkas kontrak
(`orders.csv`, `order_items.csv`, `bills.csv`, `payments.csv`, `visits.csv`)
yang diturunkan dari folder `bersih`, lalu dirusak pada satu titik saja.

Daftar libur nasional **tidak** disalin ke sini: validator membacanya dari
`api/src/config/libur-nasional.js` di repo.

| Folder | Aturan yang wajib GAGAL | Yang diubah |
|---|---|---|
| `bersih` | tidak ada, wajib 15/15 | data acuan |
| `kunjungan_tanpa_pesanan` | 1 | pesanan O006 dibuang, kunjungan V006 tetap duduk |
| `disajikan_setelah_pulang` | 2 | V003 pulang 17:20, pesanan disajikan 17:23 |
| `minuman_pertama` | 3 dan 12 | pesanan pertama V001 hanya Es Teh Manis |
| `lima_pic_meleset` | 4 | semua Cobek Belut diganti Tumis Kangkung |
| `bakakak_bukan_juara` | 5 | dua kunjungan tambahan hanya memesan Nila Bakar sehingga menyalip Bakakak |
| `pasangan_bakakak` | 6 | nasi dibuang dari dua pesanan Bakakak, rasio nasi jatuh ke 0.67 |
| `saji_90_menit` | 7 | O001 disajikan 90 menit setelah pesan, jam pulang V001 ikut digeser agar aturan 2 tetap lulus |
| `masak_5_menit` | 8 | O001 siap 5 menit setelah mulai dimasak |
| `porsi_bakakak_salah` | 9 | grup 6 orang (V002) hanya dapat 1 ekor, wajibnya 2 |
| `harga_tidak_cocok` | 10 | Bakakak ditulis 999.000, `menu.csv` bilang 120.000 |
| `jumlah_nol` | 11 | Nasi ditulis jumlah 0, batas bawahnya 1 |
| `tanggal_merah_hilang` | 13 | V003 dan V004 dibuang sehingga 2026-08-17 janggal dari data |
| `kode_menu_asing` | 14 | semua M11 ditulis M99 yang tidak ada di `menu.csv` |
| `pesanan_tanpa_item` | 15 | pesanan O007 ditambahkan tanpa satu pun baris `order_items` |

Aturan yang melarang tamu duduk setelah jam tutup sengaja tidak dibuat: PIC 38 mengizinkan tamu makan sampai selesai walau lewat jam tutup.

`minuman_pertama` sengaja melanggar dua aturan sekaligus karena keduanya
menguji hal yang sama dari dua sisi: aturan 3 menuntut makanan di pesanan
pertama, aturan 12 hanya melarang pesanan pertama yang isinya minuman saja.
