# Laporan evaluasi asisten: gemini / gemini-3.5-flash-lite

- Waktu: 2026-12-05T11:35:29+07:00
- Jumlah pertanyaan: 12
- Mode tool: planned; embedding: gemini-embedding-2
- Intent: classifier diputar ulang dari reports/intent_routing_labels_tambahan.jsonl (ditemukan di cache 12, tidak ada 0)
- Dijawab oleh: {'gemini': 12}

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
| Akurasi intent (router; informatif) | 91.7% | - |
| Bahasa terdeteksi benar | 100.0% | - |
| Latensi p50 / p95 (semua, tanpa cache) | 3763 ms / 15052 ms | - |
| Latensi p50 / p95 (hanya yang memanggil LLM) | 3763 ms / 15052 ms | - |
| Panggilan LLM / token masuk / token keluar | 12 / 18975 / 1110 | - |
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
| keluhan | 3 | 3 | 100.0% |
| topik_baru | 9 | 9 | 100.0% |

## Butir yang gagal (0)

Tidak ada.
