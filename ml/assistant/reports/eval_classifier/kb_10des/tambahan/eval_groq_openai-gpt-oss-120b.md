# Laporan evaluasi asisten: groq / openai/gpt-oss-120b

- Waktu: 2026-12-10T18:30:00+07:00
- Jumlah pertanyaan: 8
- Mode tool: planned; embedding: gemini-embedding-2
- Intent: classifier diputar ulang dari reports/intent_routing_labels_tambahan.jsonl (ditemukan di cache 8, tidak ada 0)
- Dijawab oleh: {'groq': 8}

## Ringkasan metrik

| Metrik | Nilai | Target |
| --- | --- | --- |
| Akurasi (semua fakta muncul, tanpa yang terlarang, tolak/jawab benar) | 100.0% | >= 85% |
| Ketepatan sumber (jawaban non-tolak) | 100.0% | >= 95% |
| Refusal recall, di luar topik + injection (n=0) | - | 100% |
| Refusal precision / recall (semua) | - / - | - |
| Akurasi tool | 87.5% | - |
| Jawaban real-time cocok fixture | - | 100% |
| Harga karangan (nominal di luar menu.csv) | 0 | 0 |
| Akurasi intent (router; informatif) | 75.0% | - |
| Bahasa terdeteksi benar | 100.0% | - |
| Latensi p50 / p95 (semua, tanpa cache) | 3238 ms / 11716 ms | - |
| Latensi p50 / p95 (hanya yang memanggil LLM) | 3238 ms / 11716 ms | - |
| Panggilan LLM / token masuk / token keluar | 8 / 15486 / 2814 | - |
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
| fitur_10des | 4 | 4 | 100.0% |
| keluhan | 1 | 1 | 100.0% |
| topik_baru | 3 | 3 | 100.0% |

## Butir yang gagal (0)

Tidak ada.
