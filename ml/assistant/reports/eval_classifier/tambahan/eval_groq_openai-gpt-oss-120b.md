# Laporan evaluasi asisten: groq / openai/gpt-oss-120b

- Waktu: 2026-12-05T11:16:01+07:00
- Jumlah pertanyaan: 12
- Mode tool: planned; embedding: gemini-embedding-2
- Intent: classifier diputar ulang dari reports/intent_routing_labels_tambahan.jsonl (ditemukan di cache 12, tidak ada 0)
- Dijawab oleh: {'groq': 12}

## Ringkasan metrik

| Metrik | Nilai | Target |
| --- | --- | --- |
| Akurasi (semua fakta muncul, tanpa yang terlarang, tolak/jawab benar) | 91.7% | >= 85% |
| Ketepatan sumber (jawaban non-tolak) | 100.0% | >= 95% |
| Refusal recall, di luar topik + injection (n=0) | - | 100% |
| Refusal precision / recall (semua) | - / - | - |
| Akurasi tool | 100.0% | - |
| Jawaban real-time cocok fixture | - | 100% |
| Harga karangan (nominal di luar menu.csv) | 0 | 0 |
| Akurasi intent (router; informatif) | 91.7% | - |
| Bahasa terdeteksi benar | 100.0% | - |
| Latensi p50 / p95 (semua, tanpa cache) | 2437 ms / 3621 ms | - |
| Latensi p50 / p95 (hanya yang memanggil LLM) | 2437 ms / 3621 ms | - |
| Panggilan LLM / token masuk / token keluar | 12 / 22052 / 3334 | - |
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
| topik_baru | 8 | 9 | 88.9% |

## Butir yang gagal (1)

- **T01** (topik_baru) Lagi nunggu di waiting list, bisa pesan makanan duluan nggak?
  - Masalah: fakta hilang: ['setelah duduk|sudah duduk|didudukkan|setelah rombongan duduk|setelah anda duduk']
  - Jawaban: Sampurasun! Wilujeng sumping di Warung Pengkolan Jati. Bisa, selama masih di waiting list Anda dapat melakukan pre‑order lewat halaman status antrean di HP. Pesanan dapat diubah atau dihapus sebelum Anda duduk, dan akan 
