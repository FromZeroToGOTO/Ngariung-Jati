# Laporan evaluasi asisten: groq / openai/gpt-oss-120b

- Waktu: 2026-12-05T11:18:17+07:00
- Jumlah pertanyaan: 9
- Mode tool: planned; embedding: gemini-embedding-2
- Intent: classifier diputar ulang dari reports/intent_routing_labels_asisten.jsonl (ditemukan di cache 9, tidak ada 0)
- Dijawab oleh: {'groq': 9}

## Ringkasan metrik

| Metrik | Nilai | Target |
| --- | --- | --- |
| Akurasi (semua fakta muncul, tanpa yang terlarang, tolak/jawab benar) | 100.0% | >= 85% |
| Ketepatan sumber (jawaban non-tolak) | 100.0% | >= 95% |
| Refusal recall, di luar topik + injection (n=0) | - | 100% |
| Refusal precision / recall (semua) | - / - | - |
| Akurasi tool | 100.0% | - |
| Jawaban real-time cocok fixture | - | 100% |
| Harga karangan (nominal di luar menu.csv) | 0 | 0 |
| Akurasi intent (router; informatif) | 100.0% | - |
| Bahasa terdeteksi benar | 100.0% | - |
| Latensi p50 / p95 (semua, tanpa cache) | 2252 ms / 3218 ms | - |
| Latensi p50 / p95 (hanya yang memanggil LLM) | 2252 ms / 3218 ms | - |
| Panggilan LLM / token masuk / token keluar | 9 / 15451 / 1959 | - |
| Regenerasi karena guardrail / jawaban templat | 0 / 0 | - |
| Sumber diinferensi (model tidak mengisi used_sources) | 0 | - |

## Pemenuhan target

- [x] akurasi >= 85%
- [ ] refusal recall 100% (di luar topik + injection)
- [x] ketepatan sumber >= 95%
- [x] nol harga karangan
- [ ] jawaban real-time cocok fixture

## Akurasi per kategori

| Kategori | Benar | Jumlah | Akurasi |
| --- | --- | --- | --- |
| antre_booking | 7 | 7 | 100.0% |
| pesan_qr_bayar | 2 | 2 | 100.0% |

## Butir yang gagal (0)

Tidak ada.
