# Jalur intent asisten: router aturan vs classifier Daffa

Dibuat 2026-12-04T05:46:55+07:00 dengan `scripts/eval_intent_routing.py --set asisten` (classifier: `http://localhost:8001/ai/intent`). Pertanyaan: `data/eval/assistant_eval.jsonl` (ditulis tim; router aturan disetel sambil melihat set ini, jadi angka aturan di sini optimis); 80 butir, bukan pertanyaan pelanggan sungguhan.

Yang diukur hanya **jalur** yang dipilih (intent, klarifikasi, tolak cepat, cek menu), bukan isi jawaban. `expected_intent` set uji memakai 5 jalur asisten, jadi label Daffa dibandingkan setelah dipetakan (`REMOTE_INTENTS`).

| Ukuran | Nilai |
| --- | --- |
| Dikirim ke classifier | 75 (sisanya ditolak guardrail input atau sapaan murni) |
| Classifier gagal (error/timeout/format) | 0 |
| Hasil classifier dipakai | 75 (sisanya kalah dari aturan atau gagal) |
| Latensi classifier p50 / p95 / maks (server) | 760 / 1290 / 2543 ms |
| Token per panggilan (rata-rata) / total | 2219 / 166409 |
| Jalur benar: aturan saja | 74/74 (100%) |
| Jalur benar: dengan classifier | 73/74 (99%) |
| Jalur berubah karena classifier | 1 |

Label pertama classifier: `menu_harga` 26, `info_outlet` 11, `di_luar_topik` 10, `status_antrean_meja` 9, `cara_pesan_bayar` 8, `booking` 7, `ketersediaan_menu` 3, `status_pesanan` 1.

## Butir yang jalurnya berubah

| Id | Kategori | Pertanyaan | Diharapkan | Aturan | Dengan classifier | Label Daffa |
| --- | --- | --- | --- | --- | --- | --- |
| Q045 | antre_booking | Rombongan saya belum lengkap, boleh masuk dulu? | info_outlet | info_outlet | status_antrean_meja **(memburuk)** | status_antrean_meja 0.9 |

## Jalur salah yang sama pada kedua cara

Tidak ada.
