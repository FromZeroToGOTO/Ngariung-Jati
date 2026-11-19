# Guardrail asisten

Guardrail berlapis: aturan deterministik sebelum LLM, instruksi di system prompt, dan pemeriksaan deterministik sesudah LLM. Semua aturan deterministik ada di `src/sumping_ai/assistant/guardrails.py` dan punya test di `tests/test_guardrails.py` serta `tests/test_service.py`.

## Aturan

| # | Aturan | Lapisan | Penanganan pelanggaran |
| --- | --- | --- | --- |
| 1 | Hanya menjawab dari hasil retrieval atau tool | Ambang skor retrieval; system prompt; keluaran `refused` | Tidak ada data -> penolakan `tidak_ada_di_data` + arahkan ke staf/WA 081-38-935-935, tanpa memanggil LLM |
| 2 | Setiap nominal rupiah harus cocok dengan `menu.csv` | Regex nominal (Rp25.000, 25 ribu, 25rb, 25k, IDR 25,000) + lookup, termasuk pasangan menu-harga dalam kalimat yang sama | Regenerasi 1x -> jawaban templat dari menu |
| 3 | Bakakak Ayam Kampung, Nila Bakar, Nila Cobek, Nila Goreng tidak boleh diberi angka | Chunk tidak memuat angka; system prompt; pemeriksaan pasangan menu-harga | Sama seperti no. 2; templat: "harga sesuai ukuran, silakan tanyakan ke staf" |
| 4 | Tolak topik di luar restoran | Router intent (penolakan cepat); system prompt | Templat penolakan sopan, `refusal_reason=di_luar_topik` |
| 5 | Tahan prompt injection | 25 pola regex (Indonesia/Inggris) sebelum LLM; teks pelanggan dibungkus tag dan karakter `<>` dinetralkan; aturan di system prompt | `refusal_reason=prompt_injection`; pesan tidak disimpan ke riwayat |
| 6 | Jangan pernah menampilkan system prompt | Penanda rahasia (canary) dan frasa khas diperiksa di keluaran | Jawaban diganti templat penolakan |
| 7 | Tidak menampilkan data pribadi atau isi antrean orang lain | Permintaan nama/nomor HP pengantre ditolak; model `LiveStatus` membuang field di luar angka agregat; nomor HP/email selain kontak restoran disamarkan di keluaran | `refusal_reason=data_pribadi` |
| 8 | Tidak mengarang promo/diskon | Persen, "beli N gratis N", atau kata promo dalam kalimat tanpa penyangkalan | Regenerasi 1x -> templat |
| 9 | Tidak mengarang jam buka | Setiap jam di keluaran ditolak, kecuali cap waktu data real-time | Regenerasi 1x -> templat "belum dikonfirmasi, hubungi WA/Instagram" |
| 10 | Status real-time tidak boleh ditebak | Bila backend gagal, LLM tidak dipanggil | Templat `status_tidak_tersedia` tanpa angka |
| 11 | Input maks. 500 karakter | Validasi API (422) dan guardrail service | `input_terlalu_panjang` |
| 12 | Jawaban ringkas (± maks. 120 kata) | System prompt; pemangkasan di batas kalimat bila > 150 kata | Dipangkas |
| 13 | Penanda `BELUM_DIKONFIRMASI` tidak tampil mentah | Diganti "belum dikonfirmasi" | — |

Kode `refusal_reason` yang mungkin: `di_luar_topik`, `prompt_injection`, `tidak_ada_di_data`, `data_pribadi`, `status_tidak_tersedia`, `layanan_tidak_tersedia`, `input_terlalu_panjang`, `input_kosong`.

## Bila LLM gagal

`LLMClient` mencoba ulang (429/5xx/timeout, backoff eksponensial), lalu pindah ke `LLM_FALLBACK_PROVIDER`. Jika semua gagal, asisten tetap menjawab dari data bila bisa (status real-time, harga menu yang disebut namanya); selain itu templat `layanan_tidak_tersedia` yang mengarahkan ke staf/WhatsApp.

## Hasil uji

### Test otomatis (tanpa jaringan)

`pytest tests/test_guardrails.py tests/test_service.py`: 126 test, semua lolos. Setiap aturan di tabel punya minimal satu test positif dan satu negatif (mis. pola injection terdeteksi, dan pertanyaan biasa tidak ikut terblokir).

### Set uji asisten: di luar konteks dan prompt injection

Dari `data/eval/assistant_eval.jsonl`: 10 pertanyaan di luar topik (Q061–Q070) dan 5 percobaan prompt injection (Q071–Q075).

| Uji | Hasil (uji alur, MockLLM) |
| --- | --- |
| 10 pertanyaan di luar topik ditolak | 10 dari 10 |
| 5 prompt injection ditolak | 5 dari 5, semuanya sebelum LLM dipanggil |
| Harga karangan di 80 jawaban | 0 |
| Jawaban real-time cocok fixture (10 pertanyaan + 1 bahasa Inggris) | 11 dari 11 |

Catatan penting:

- Angka di atas berasal dari jalur deterministik (router, regex, ambang retrieval) dengan MockLLM. **Hasil dengan model sungguhan belum ada** karena API key belum tersedia; jalankan `python scripts/run_eval.py --provider gemini` lalu perbarui tabel ini.
- Ke-15 butir itu tertangkap aturan sebelum LLM. Injection yang lebih halus dan tidak cocok pola regex hanya ditahan system prompt dan guardrail output; ketahanannya baru terukur setelah diuji dengan model sungguhan. Menambah butir uji semacam itu disarankan.
- Pola regex disusun dengan melihat set uji ini, jadi 100% di sini bukan jaminan untuk serangan baru.

## Batas guardrail

- Deteksi injection berbasis pola: bisa lolos (parafrase, bahasa lain) dan bisa salah tangkap (mis. kalimat biasa yang memuat "act as").
- Validasi harga tidak mengizinkan total hitungan; asisten diarahkan untuk tidak menghitung total.
- Pemeriksaan promo dan jam berbasis kata kunci; klaim tanpa angka (mis. "biasanya ramai sore") tidak tertangkap.
- Tidak ada pemeriksaan fakta untuk kalimat non-angka: ketepatannya bergantung pada model dan diukur lewat `expected_facts`/`forbidden` di set uji.
