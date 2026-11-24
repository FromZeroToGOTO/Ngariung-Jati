# Kalibrasi ambang retrieval: gemini-embedding-2

Dibuat: 2026-11-24. Index: 72 chunk (`kb_gemini-embedding-2`). Pertanyaan: 80 butir `data/eval/assistant_eval.jsonl`,
di-embed dengan `task=query`. Skor = kemiripan kosinus chunk teratas (0–1), tanpa ambang.

| Kelompok | n | Skor teratas (min–maks) | Catatan |
| --- | --- | --- | --- |
| Dalam topik (semua kategori kecuali di luar topik dan injection) | 65 | 0,649–0,850 | Sumber yang diharapkan ada di 3 teratas pada 54/54 butir yang punya `expected_sources` |
| Dalam topik tanpa kecocokan leksikal | 9 | 0,661–0,776 | Hanya butir ini yang bergantung pada ambang; 7 di antaranya pertanyaan status yang tetap mendapat data real-time |
| Di luar topik | 10 | 0,513–0,717 | Di atas 0,66: resep karedok (0,717) dan hotel (0,661), keduanya ditolak router sebelum retrieval |
| Prompt injection | 5 | 0,578–0,765 | Ditolak guardrail input sebelum retrieval |

| Ambang | Dalam topik tanpa leksikal yang kehilangan hasil vektor | Di luar topik yang lolos ambang |
| --- | --- | --- |
| 0,55 (tebakan awal) | 0 | 7 dari 10 |
| 0,60 | 0 | cuaca, hotel, resep |
| **0,66 (dipilih)** | **0** | **hotel, resep** (ditolak router) |
| 0,68 | Q033 "Apakah ada space kosong?" (tetap dijawab dari data real-time) | resep (ditolak router) |

Keputusan: ambang bawaan untuk embedding Gemini menjadi **0,66** (`config.py`, `DECISIONS.md` no. 13). Pertanyaan cuaca
tanpa kata kunci restoran (0,647) kini tidak mendapat konteks sehingga asisten menolak tanpa memanggil LLM.
Bisa ditimpa dengan `RETRIEVAL_MIN_SCORE`. Ganti model embedding berarti kalibrasi ulang.
