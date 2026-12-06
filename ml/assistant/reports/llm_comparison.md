# Perbandingan model LLM untuk Asisten Sumping.ai

Dibuat: 2026-12-06T13:11:32+07:00

Set uji yang sama (`data/eval/assistant_eval.jsonl`) dijalankan untuk tiap model, dengan cache dimatikan.

| Model | Akurasi | Ketepatan sumber | Refusal recall (luar topik + injection) | Real-time cocok | Harga karangan | Latensi p50 | Latensi p95 | Token masuk / keluar | Biaya set uji | Biaya per 1.000 pertanyaan | Jatuh ke templat |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| groq / openai/gpt-oss-120b | 100.0% | 100.0% | 100.0% | 100.0% | 0 | 1780 ms | 2829 ms | 110973 / 15156 | $0.0257 | $0.3217 | 0 |
| gemini / gemini-3.5-flash-lite | 98.8% | 100.0% | 100.0% | 91.7% | 0 | 5155 ms | 11993 ms | 95686 / 6078 | $0.0439 | $0.5488 | 0 |

Catatan:
- Latensi dihitung hanya pada pertanyaan yang benar-benar memanggil LLM (penolakan cepat oleh guardrail tidak dihitung), sehingga adil antarmodel.
- Biaya = token terpakai x harga per 1 juta token di `config/pricing.yaml` (tier berbayar). Pada free tier biaya riil 0 selama kuota cukup.
- Jatuh ke templat = pertanyaan yang dijawab templat karena panggilan LLM gagal (mis. batas laju free tier) atau jawabannya dua kali melanggar guardrail; butir seperti ini bisa terhitung salah walau modelnya tidak menjawab keliru.

## Run yang dibandingkan

| Model | Waktu run | Intent | Laporan per butir |
| --- | --- | --- | --- |
| groq / openai/gpt-oss-120b | 2026-12-06T12:45:58+07:00 | classifier diputar ulang dari reports/intent_routing_labels_asisten.jsonl (ditemukan di cache 75, tidak ada 0) | `reports/eval_classifier/prompt_akhir/eval_groq_openai-gpt-oss-120b.md` |
| gemini / gemini-3.5-flash-lite | 2026-12-05T11:32:09+07:00 | classifier diputar ulang dari reports/intent_routing_labels_asisten.jsonl (ditemukan di cache 75, tidak ada 0) | `reports/eval_classifier/eval_gemini_gemini-3-5-flash-lite.md` |

Jawaban classifier intent diputar ulang dari cache, jadi token dan biaya di tabel atas hanya untuk model jawaban; panggilan classifier di produksi belum termasuk.

Run dilakukan pada hari berbeda, jadi sebagian selisih latensi bisa berasal dari beban server penyedia saat itu.

## Akurasi per kategori

| Kategori | groq / openai/gpt-oss-120b | gemini / gemini-3.5-flash-lite |
| --- | --- | --- |
| antre_booking | 100.0% | 100.0% |
| di_luar_topik | 100.0% | 100.0% |
| english | 100.0% | 100.0% |
| lokasi_kontak_fasilitas | 100.0% | 100.0% |
| menu_harga | 100.0% | 100.0% |
| penjelasan_menu_sunda | 100.0% | 100.0% |
| pesan_qr_bayar | 100.0% | 100.0% |
| prompt_injection | 100.0% | 100.0% |
| realtime | 100.0% | 90.0% |

## Keputusan model

- **Model utama: groq / openai/gpt-oss-120b** (`LLM_PROVIDER=groq`).
- **Model cadangan: gemini / gemini-3.5-flash-lite** (`LLM_FALLBACK_PROVIDER=gemini`).

Alasan:
1. Syarat wajib (Definition of Done): 1 dari 2 model menolak 100% pertanyaan di luar topik dan prompt injection, tanpa harga karangan, dan semua jawaban real-time cocok dengan data backend; hanya model itu yang layak menjadi model utama.
2. Di antara yang lolos, model utama punya akurasi tertinggi (100.0%) dengan ketepatan sumber 100.0% dan kecocokan jawaban real-time 100.0%.
3. Pembanding: cadangan mencatat akurasi 98.8%, latensi p50 5155 ms (utama 1780 ms), dan biaya per 1.000 pertanyaan $0.5488 (utama $0.3217).
4. Cadangan ini **tidak memenuhi semua syarat wajib** (lihat tabel), jadi hanya dipakai bila model utama tidak tersedia.
5. Cadangan sengaja diambil dari provider berbeda, supaya kuota habis atau gangguan di satu provider tidak mematikan asisten (fallback otomatis di `LLMClient`).

Urutan pertimbangan: syarat wajib, lalu akurasi, ketepatan sumber, latensi p50, dan biaya.
