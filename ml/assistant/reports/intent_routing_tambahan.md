# Jalur intent asisten: router aturan vs classifier Daffa

Dibuat 2026-12-04T05:47:02+07:00 dengan `scripts/eval_intent_routing.py --set tambahan` (classifier: `http://localhost:8001/ai/intent`). Pertanyaan: `data/eval/assistant_eval_tambahan.jsonl` (12 butir topik KB baru 2 Des dan keluhan); 12 butir, bukan pertanyaan pelanggan sungguhan.

Yang diukur hanya **jalur** yang dipilih (intent, klarifikasi, tolak cepat, cek menu), bukan isi jawaban. `expected_intent` set uji memakai 5 jalur asisten, jadi label Daffa dibandingkan setelah dipetakan (`REMOTE_INTENTS`).

| Ukuran | Nilai |
| --- | --- |
| Dikirim ke classifier | 12 (sisanya ditolak guardrail input atau sapaan murni) |
| Classifier gagal (error/timeout/format) | 0 |
| Hasil classifier dipakai | 11 (sisanya kalah dari aturan atau gagal) |
| Latensi classifier p50 / p95 / maks (server) | 891 / 1305 / 1305 ms |
| Token per panggilan (rata-rata) / total | 2298 / 27575 |
| Jalur benar: aturan saja | 6/12 (50%) |
| Jalur benar: dengan classifier | 11/12 (92%) |
| Jalur berubah karena classifier | 5 |

Label pertama classifier: `cara_pesan_bayar` 4, `keluhan` 3, `menu_harga` 3, `di_luar_topik` 1, `status_pesanan` 1.

## Butir yang jalurnya berubah

| Id | Kategori | Pertanyaan | Diharapkan | Aturan | Dengan classifier | Label Daffa |
| --- | --- | --- | --- | --- | --- | --- |
| T01 | topik_baru | Lagi nunggu di waiting list, bisa pesan makanan duluan nggak? | cara_pesan_bayar | menu_harga | cara_pesan_bayar (membaik) | cara_pesan_bayar 0.9 |
| T02 | topik_baru | Aku salah pencet pesan es teh, bisa dihapus sendiri? | cara_pesan_bayar | menu_harga | cara_pesan_bayar (membaik) | cara_pesan_bayar 0.9 |
| T03 | topik_baru | Ayamnya udah dimasak tapi aku mau cancel, gimana? | cara_pesan_bayar | di_luar_topik | cara_pesan_bayar (membaik) | keluhan 0.9 |
| T10 | keluhan | Makanannya udah dingin pas datang, gimana nih? | cara_pesan_bayar | menu_harga | cara_pesan_bayar (membaik) | keluhan 0.9 |
| T12 | keluhan | Mejanya kotor banyak lalat | cara_pesan_bayar | di_luar_topik | cara_pesan_bayar (membaik) | keluhan 0.9 |

## Jalur salah yang sama pada kedua cara

- T05 (topik_baru): diharapkan `cara_pesan_bayar`, didapat `menu_harga`
