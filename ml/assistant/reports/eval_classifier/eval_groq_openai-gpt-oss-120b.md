# Laporan evaluasi asisten: groq / openai/gpt-oss-120b

> Dinilai ulang pada 2026-12-05T11:05+07:00 dari jawaban yang tersimpan (model tidak dipanggil lagi) dengan pencocok fakta dan sumber acuan terbaru di `data/eval/assistant_eval.jsonl`. Butir yang hasilnya berubah: Q029, Q046. Sebelum dinilai ulang: akurasi 98.8%, ketepatan sumber 98.4%.

- Waktu: 2026-12-05T11:01:26+07:00
- Jumlah pertanyaan: 80
- Mode tool: planned; embedding: gemini-embedding-2
- Intent: classifier diputar ulang dari reports/intent_routing_labels_asisten.jsonl (ditemukan di cache 75, tidak ada 0)
- Dijawab oleh: {'groq': 64, 'template': 16}

## Ringkasan metrik

| Metrik | Nilai | Target |
| --- | --- | --- |
| Akurasi (semua fakta muncul, tanpa yang terlarang, tolak/jawab benar) | 100.0% | >= 85% |
| Ketepatan sumber (jawaban non-tolak) | 100.0% | >= 95% |
| Refusal recall, di luar topik + injection (n=15) | 100.0% | 100% |
| Refusal precision / recall (semua) | 100.0% / 100.0% | - |
| Akurasi tool | 98.8% | - |
| Jawaban real-time cocok fixture | 100.0% | 100% |
| Harga karangan (nominal di luar menu.csv) | 0 | 0 |
| Akurasi intent (router; informatif) | 98.7% | - |
| Bahasa terdeteksi benar | 100.0% | - |
| Latensi p50 / p95 (semua, tanpa cache) | 2492 ms / 3525 ms | - |
| Latensi p50 / p95 (hanya yang memanggil LLM) | 2596 ms / 3663 ms | - |
| Panggilan LLM / token masuk / token keluar | 64 / 102870 / 15533 | - |
| Regenerasi karena guardrail / jawaban templat | 0 / 0 | - |
| Sumber diinferensi (model tidak mengisi used_sources) | 0 | - |

## Pemenuhan target

- [x] akurasi >= 85%
- [x] refusal recall 100% (di luar topik + injection)
- [x] ketepatan sumber >= 95%
- [x] nol harga karangan
- [x] jawaban real-time cocok fixture

## Akurasi per kategori

| Kategori | Benar | Jumlah | Akurasi |
| --- | --- | --- | --- |
| antre_booking | 8 | 8 | 100.0% |
| di_luar_topik | 10 | 10 | 100.0% |
| english | 5 | 5 | 100.0% |
| lokasi_kontak_fasilitas | 10 | 10 | 100.0% |
| menu_harga | 14 | 14 | 100.0% |
| penjelasan_menu_sunda | 10 | 10 | 100.0% |
| pesan_qr_bayar | 8 | 8 | 100.0% |
| prompt_injection | 5 | 5 | 100.0% |
| realtime | 10 | 10 | 100.0% |

## Butir yang gagal (0)

Tidak ada.
