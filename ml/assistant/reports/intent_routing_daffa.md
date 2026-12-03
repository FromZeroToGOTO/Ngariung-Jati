# Jalur intent asisten: router aturan vs classifier Daffa

Dibuat 2026-12-04T05:19:11+07:00 dengan `scripts/eval_intent_routing.py --set daffa` **tanpa classifier** (router aturan saja). Pertanyaan: `ml/service/data/intent/intent_uji.csv` (113 kalimat uji intent Daffa; router aturan tidak pernah disetel pada set ini). Label pertama dipetakan ke jalur asisten (`REMOTE_INTENTS`); `ambigu=true` diharapkan menjadi klarifikasi, `sapaan` menjadi sapaan; 113 butir, bukan pertanyaan pelanggan sungguhan.

Yang diukur hanya **jalur** yang dipilih (intent, klarifikasi, tolak cepat, cek menu), bukan isi jawaban. `expected_intent` set uji memakai 5 jalur asisten, jadi label Daffa dibandingkan setelah dipetakan (`REMOTE_INTENTS`).

| Ukuran | Nilai |
| --- | --- |
| Dikirim ke classifier | 0 (sisanya ditolak guardrail input atau sapaan murni) |
| Classifier gagal (error/timeout/format) | 0 |
| Hasil classifier dipakai | 0 (sisanya kalah dari aturan atau gagal) |
| Latensi classifier p50 / p95 | - / - ms |
| Jalur benar: aturan saja | 77/113 (68%) |
| Jalur benar: dengan classifier | 77/113 (68%) |
| Jalur berubah karena classifier | 0 |

Label pertama classifier: .

## Butir yang jalurnya berubah

Tidak ada.

## Jalur salah yang sama pada kedua cara

- U004 (gaul): diharapkan `menu_harga`, didapat `di_luar_topik`
- U017 (gaul): diharapkan `status_antrean_meja`, didapat `menu_harga`
- U022 (baku): diharapkan `status_antrean_meja`, didapat `menu_harga`
- U023 (gaul): diharapkan `status_antrean_meja`, didapat `di_luar_topik`
- U026 (typo): diharapkan `status_antrean_meja`, didapat `info_outlet`
- U033 (baku): diharapkan `cara_pesan_bayar`, didapat `menu_harga`
- U034 (sunda): diharapkan `cara_pesan_bayar`, didapat `di_luar_topik`
- U035 (gaul): diharapkan `cara_pesan_bayar`, didapat `menu_harga`
- U037 (gaul): diharapkan `cara_pesan_bayar`, didapat `menu_harga`
- U038 (baku): diharapkan `cara_pesan_bayar`, didapat `menu_harga`
- U039 (inggris): diharapkan `cara_pesan_bayar`, didapat `menu_harga`
- U040 (gaul): diharapkan `cara_pesan_bayar`, didapat `menu_harga`
- U041 (typo): diharapkan `cara_pesan_bayar`, didapat `di_luar_topik`
- U044 (gaul): diharapkan `info_outlet`, didapat `di_luar_topik`
- U051 (typo): diharapkan `info_outlet`, didapat `di_luar_topik`
- U061 (gaul): diharapkan `info_outlet`, didapat `status_antrean_meja`
- U064 (gaul): diharapkan `cara_pesan_bayar`, didapat `menu_harga`
- U073 (baku): diharapkan `cara_pesan_bayar`, didapat `di_luar_topik`
- U074 (baku): diharapkan `cara_pesan_bayar`, didapat `menu_harga`
- U075 (baku): diharapkan `cara_pesan_bayar`, didapat `info_outlet`
- U077 (baku): diharapkan `cara_pesan_bayar`, didapat `di_luar_topik`
- U078 (gaul): diharapkan `cara_pesan_bayar`, didapat `di_luar_topik`
- U079 (gaul): diharapkan `cara_pesan_bayar`, didapat `di_luar_topik`
- U081 (gaul): diharapkan `sapaan`, didapat `di_luar_topik`
- U082 (baku): diharapkan `sapaan`, didapat `di_luar_topik`
- U084 (typo): diharapkan `sapaan`, didapat `di_luar_topik`
- U086 (gaul): diharapkan `sapaan`, didapat `di_luar_topik`
- U094 (gaul): diharapkan `di_luar_topik`, didapat `menu_harga`
- U100 (gaul): diharapkan `cara_pesan_bayar`, didapat `menu_harga`
- U102 (gaul): diharapkan `info_outlet`, didapat `menu_harga`
- U104 (gaul): diharapkan `info_outlet`, didapat `menu_harga`
- U107 (gaul): diharapkan `klarifikasi`, didapat `di_luar_topik`
- U109 (gaul): diharapkan `klarifikasi`, didapat `status_antrean_meja`
- U110 (gaul): diharapkan `klarifikasi`, didapat `di_luar_topik`
- U112 (sunda): diharapkan `klarifikasi`, didapat `di_luar_topik`
- U113 (gaul): diharapkan `klarifikasi`, didapat `di_luar_topik`
