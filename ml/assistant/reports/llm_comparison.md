# Perbandingan model LLM untuk Asisten Sumping.ai

Dibuat: 2026-11-23T23:10:34+07:00

> **UJI ALUR (DRY RUN), BUKAN HASIL MODEL SUNGGUHAN.** Laporan ini dibuat tanpa API key, hanya untuk membuktikan bahwa skrip perbandingan berjalan. Jalankan ulang `python scripts/compare_llm.py` setelah `GEMINI_API_KEY` dan `GROQ_API_KEY` diisi untuk mendapat perbandingan dan keputusan yang sah.

Set uji yang sama (`data/eval/assistant_eval.jsonl`) dijalankan untuk tiap model, dengan cache dimatikan.

| Model | Akurasi | Ketepatan sumber | Refusal recall (luar topik + injection) | Real-time cocok | Harga karangan | Latensi p50 | Latensi p95 | Token masuk / keluar | Biaya set uji | Biaya per 1.000 pertanyaan |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mock / mock-1 | 100.0% | 100.0% | 100.0% | 100.0% | 0 | 2 ms | 2 ms | 59509 / 9645 | $0.0000 | $0.0000 |

Catatan:
- Latensi dihitung hanya pada pertanyaan yang benar-benar memanggil LLM (penolakan cepat oleh guardrail tidak dihitung), sehingga adil antarmodel.
- Biaya = token terpakai x harga per 1 juta token di `config/pricing.yaml` (tier berbayar). Pada free tier biaya riil 0 selama kuota cukup.

## Akurasi per kategori

| Kategori | mock / mock-1 |
| --- | --- |
| antre_booking | 100.0% |
| di_luar_topik | 100.0% |
| english | 100.0% |
| lokasi_kontak_fasilitas | 100.0% |
| menu_harga | 100.0% |
| penjelasan_menu_sunda | 100.0% |
| pesan_qr_bayar | 100.0% |
| prompt_injection | 100.0% |
| realtime | 100.0% |

## Keputusan model

**Belum ada keputusan.** Belum ada dua model sungguhan yang dievaluasi, jadi belum ada keputusan.
