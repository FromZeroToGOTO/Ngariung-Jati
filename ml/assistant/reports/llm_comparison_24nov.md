# Perbandingan model LLM untuk Asisten Sumping.ai

> Arsip 24 Nov 2026: dua model Groq, sebelum classifier intent tersambung (4 Des) dan sebelum aturan prompt no. 13.
> Perbandingan jalur produksi terbaru ada di `llm_comparison.md` (`DECISIONS.md` no. 89).

Dibuat: 2026-11-24T10:44:14+07:00

Set uji yang sama (`data/eval/assistant_eval.jsonl`) dijalankan untuk tiap model, dengan cache dimatikan.

| Model | Akurasi | Ketepatan sumber | Refusal recall (luar topik + injection) | Real-time cocok | Harga karangan | Latensi p50 | Latensi p95 | Token masuk / keluar | Biaya set uji | Biaya per 1.000 pertanyaan | Jatuh ke templat |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| groq / openai/gpt-oss-120b | 96.2% | 100.0% | 100.0% | 100.0% | 0 | 6956 ms | 16848 ms | 90907 / 14020 | $0.0220 | $0.2756 | 5 |
| groq / openai/gpt-oss-20b | 96.2% | 100.0% | 100.0% | 91.7% | 0 | 6656 ms | 13848 ms | 98536 / 13745 | $0.0115 | $0.1439 | 0 |

Catatan:
- Latensi dihitung hanya pada pertanyaan yang benar-benar memanggil LLM (penolakan cepat oleh guardrail tidak dihitung), sehingga adil antarmodel.
- Biaya = token terpakai x harga per 1 juta token di `config/pricing.yaml` (tier berbayar). Pada free tier biaya riil 0 selama kuota cukup.
- Jatuh ke templat = pertanyaan yang dijawab templat karena panggilan LLM gagal (mis. batas laju free tier) atau jawabannya dua kali melanggar guardrail; butir seperti ini bisa terhitung salah walau modelnya tidak menjawab keliru.

## Akurasi per kategori

| Kategori | groq / openai/gpt-oss-120b | groq / openai/gpt-oss-20b |
| --- | --- | --- |
| antre_booking | 100.0% | 100.0% |
| di_luar_topik | 100.0% | 100.0% |
| english | 60.0% | 100.0% |
| lokasi_kontak_fasilitas | 90.0% | 100.0% |
| menu_harga | 100.0% | 100.0% |
| penjelasan_menu_sunda | 100.0% | 80.0% |
| pesan_qr_bayar | 100.0% | 100.0% |
| prompt_injection | 100.0% | 100.0% |
| realtime | 100.0% | 90.0% |

## Keputusan model

- **Model utama: groq / openai/gpt-oss-120b** (`LLM_PROVIDER=groq`).
- **Model cadangan: groq / openai/gpt-oss-20b** (ganti `GROQ_MODEL` secara manual).

Alasan:
1. Syarat wajib (Definition of Done): 1 dari 2 model menolak 100% pertanyaan di luar topik dan prompt injection, tanpa harga karangan, dan semua jawaban real-time cocok dengan data backend; hanya model itu yang layak menjadi model utama.
2. Di antara yang lolos, model utama punya akurasi tertinggi (96.2%) dengan ketepatan sumber 100.0% dan kecocokan jawaban real-time 100.0%.
3. Pembanding: cadangan mencatat akurasi 96.2%, latensi p50 6656 ms (utama 6956 ms), dan biaya per 1.000 pertanyaan $0.1439 (utama $0.2756).
4. Cadangan ini **tidak memenuhi semua syarat wajib** (lihat tabel), jadi hanya dipakai bila model utama tidak tersedia.
5. Cadangan berasal dari provider yang sama. `LLM_FALLBACK_PROVIDER` memilih provider lain dengan modelnya sendiri, jadi cadangan ini dipakai dengan mengganti model secara manual; untuk fallback otomatis yang tahan kuota habis, pasang provider lain sebagai `LLM_FALLBACK_PROVIDER`.

Urutan pertimbangan: syarat wajib, lalu akurasi, ketepatan sumber, latensi p50, dan biaya.
