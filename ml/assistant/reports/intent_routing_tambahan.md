# Jalur intent asisten: router aturan vs classifier Daffa

Dibuat 2026-12-10T18:24:19+07:00 dengan `scripts/eval_intent_routing.py --set tambahan` (classifier: `http://localhost:8001/ai/intent`). Pertanyaan: `data/eval/assistant_eval_tambahan.jsonl` (16 butir: 12 topik KB baru 2 Des dan keluhan, 4 alur aplikasi yang berubah 7–10 Des); 16 butir, bukan pertanyaan pelanggan sungguhan.

Yang diukur hanya **jalur** yang dipilih (intent, klarifikasi, tolak cepat, cek menu), bukan isi jawaban. `expected_intent` set uji memakai 5 jalur asisten, jadi label Daffa dibandingkan setelah dipetakan (`REMOTE_INTENTS`).

| Ukuran | Nilai |
| --- | --- |
| Dikirim ke classifier | 16 (sisanya ditolak guardrail input atau sapaan murni) |
| Classifier gagal (error/timeout/format) | 0 |
| Hasil classifier dipakai | 15 (sisanya kalah dari aturan atau gagal) |
| Latensi classifier p50 / p95 / maks (server) | 967 / 2326 / 2326 ms |
| Token per panggilan (rata-rata) / total | 2319 / 37107 |
| Jalur benar: aturan saja | 10/16 (62%) |
| Jalur benar: dengan classifier | 14/16 (88%) |
| Jalur berubah karena classifier | 6 |

Label pertama classifier: `cara_pesan_bayar` 5, `keluhan` 3, `menu_harga` 3, `status_pesanan` 2, `di_luar_topik` 1, `booking` 1, `status_antrean_meja` 1.

## Butir yang jalurnya berubah

| Id | Kategori | Pertanyaan | Diharapkan | Aturan | Dengan classifier | Label Daffa |
| --- | --- | --- | --- | --- | --- | --- |
| T01 | topik_baru | Lagi nunggu di waiting list, bisa pesan makanan duluan nggak? | cara_pesan_bayar | menu_harga | cara_pesan_bayar (membaik) | cara_pesan_bayar 0.9 |
| T02 | topik_baru | Aku salah pencet pesan es teh, bisa dihapus sendiri? | cara_pesan_bayar | menu_harga | cara_pesan_bayar (membaik) | cara_pesan_bayar 0.9 |
| T03 | topik_baru | Ayamnya udah dimasak tapi aku mau cancel, gimana? | cara_pesan_bayar | di_luar_topik | cara_pesan_bayar (membaik) | keluhan 0.9 |
| T10 | keluhan | Makanannya udah dingin pas datang, gimana nih? | cara_pesan_bayar | menu_harga | cara_pesan_bayar (membaik) | keluhan 0.9 |
| T12 | keluhan | Mejanya kotor banyak lalat | cara_pesan_bayar | di_luar_topik | cara_pesan_bayar (membaik) | keluhan 0.9 |
| T16 | fitur_10des | Kami rombongan 30 orang, mejanya bisa digabung? | info_outlet | info_outlet | status_antrean_meja **(memburuk)** | status_antrean_meja 0.9 |

## Jalur salah yang sama pada kedua cara

- T05 (topik_baru): diharapkan `cara_pesan_bayar`, didapat `menu_harga`
