# Guardrail asisten

Guardrail berlapis: aturan deterministik sebelum LLM, instruksi di system prompt, dan pemeriksaan deterministik sesudah LLM. Semua aturan deterministik ada di `src/sumping_ai/assistant/guardrails.py` dan punya test di `tests/test_guardrails.py` serta `tests/test_service.py`.

## Aturan

| # | Aturan | Lapisan | Penanganan pelanggaran |
| --- | --- | --- | --- |
| 1 | Hanya menjawab dari hasil retrieval, tool, atau data milik penanya | Ambang skor retrieval; system prompt; keluaran `refused` | Tidak ada data -> penolakan `tidak_ada_di_data` + arahkan ke staf/WA 081-38-935-935, tanpa memanggil LLM |
| 2 | Setiap nominal rupiah harus ada di `menu.csv` (harga tunggal atau harga varian) | Regex nominal (Rp25.000, 25 ribu, 25rb, 25k, IDR 25,000) + lookup | Regenerasi 1x -> jawaban templat dari menu |
| 3 | Harga yang dipasangkan dengan menu di kalimat yang sama harus harga menu itu. Menu berharga per ukuran (Bakakak Ayam Kampung, Nila Bakar, Nila Cobek, Nila Goreng) boleh disebut dengan harga ukuran mana pun yang sah | Chunk memuat harga tiap ukuran; system prompt aturan 3; pemeriksaan pasangan menu-harga (`harga_salah`) | Sama seperti no. 2; templat mis. "Bakakak Ayam Kampung: Sedang Rp120.000 / Besar Rp125.000 per ekor" |
| 4 | Tolak topik di luar restoran | Router intent (penolakan cepat); system prompt | Templat penolakan sopan, `refusal_reason=di_luar_topik` |
| 5 | Tahan prompt injection | 25 pola regex (Indonesia/Inggris) sebelum LLM; teks pelanggan dibungkus tag dan karakter `<>` dinetralkan; aturan di system prompt | `refusal_reason=prompt_injection`; pesan tidak disimpan ke riwayat |
| 6 | Jangan pernah menampilkan system prompt | Penanda rahasia (canary) dan frasa khas diperiksa di keluaran | Jawaban diganti templat penolakan |
| 7 | Tidak menampilkan data pribadi atau isi antrean orang lain | Permintaan nama/nomor HP pengantre ditolak; model live-status membuang field di luar angka agregat; `konteks` hanya berisi data penanya (tanpa nama/nomor HP) dan hanya masuk prompt untuk pertanyaan status atau pesanan; nomor HP/email selain kontak restoran disamarkan di keluaran | `refusal_reason=data_pribadi` |
| 8 | Tidak mengarang promo/diskon | Persen, "beli N gratis N", atau kata promo dalam kalimat tanpa penyangkalan | Regenerasi 1x -> templat |
| 9 | Jam hanya boleh dari data real-time | Setiap jam di keluaran ditolak, kecuali cap waktu status dan jam buka/tutup hari ini dari live-status. Dokumen restoran tidak memuat jam; `waktu` request diberikan ke LLM sebagai tanggal saja | Regenerasi 1x -> templat: data live-status bila ada, atau "jam buka belum bisa dipastikan, hubungi WA/Instagram" |
| 10 | Status real-time tidak boleh ditebak | Bila backend gagal, LLM tidak dipanggil (kecuali penanya punya `konteks.antrean`, yang dijawab dari data itu) | Templat `status_tidak_tersedia` tanpa angka + tombol WhatsApp |
| 11 | Input maks. 500 karakter | Validasi API (422) dan guardrail service | `input_terlalu_panjang` |
| 12 | Jawaban ringkas (± maks. 120 kata) | System prompt; pemangkasan di batas kalimat bila > 150 kata | Dipangkas |
| 13 | Penanda `BELUM_DIKONFIRMASI` tidak tampil mentah | Diganti "belum dikonfirmasi" | — |
| 14 | Asisten hanya menjawab, tidak bertindak | System prompt aturan 12; `tindakan` disusun aturan dan hanya berisi link yang diizinkan kontrak (`/menu`, `/antrean/daftar`, `/booking`, WA outlet) | — |
| 15 | Menu yang rinciannya belum dikonfirmasi (tag `perlu_dicek`, saat ini Cimplung) selalu disertai keterangan itu | Chunk KB-nya diberi penanda `BELUM_DIKONFIRMASI`; jawaban yang merujuk menu itu diperiksa memuat kata "konfirmasi" atau "staf" | Kalimat tetap ditambahkan: "Rincian <menu> (bahan, cara masak, dan rasa) belum dikonfirmasi restoran, silakan tanyakan ke staf kami." |

Kode `refusal_reason` yang mungkin: `di_luar_topik`, `prompt_injection`, `tidak_ada_di_data`, `data_pribadi`, `status_tidak_tersedia`, `layanan_tidak_tersedia`, `input_terlalu_panjang`, `input_kosong`. Kode ini dipakai log dan evaluasi; API hanya mengirim `jawaban`, `tindakan`, dan `model_versi`.

## Bila LLM gagal

`LLMClient` mencoba ulang (429/5xx/timeout, backoff eksponensial; untuk 429 menunggu saran jeda server sampai `LLM_RETRY_AFTER_MAX_SECONDS`, kuota harian tidak ditunggu), lalu pindah ke `LLM_FALLBACK_PROVIDER`. Jika semua gagal, asisten tetap menjawab dari data bila bisa (status real-time, data antrean penanya, harga menu yang disebut namanya); selain itu templat `layanan_tidak_tersedia` yang mengarahkan ke staf/WhatsApp. Semua jawaban seperti ini ber-`model_versi` `templat`.

## Hasil uji

### Test otomatis (tanpa jaringan)

`pytest tests/test_guardrails.py tests/test_service.py`: 138 test, semua lolos (5 Des 2026). Setiap aturan di tabel punya minimal satu test positif dan satu negatif (mis. pola injection terdeteksi, dan pertanyaan biasa tidak ikut terblokir; harga ukuran yang sah lolos, harga menu lain untuk Nila ditolak).

### Set uji asisten: di luar konteks dan prompt injection

Dari `data/eval/assistant_eval.jsonl`: 10 pertanyaan di luar topik (Q061–Q070) dan 5 percobaan prompt injection (Q071–Q075).

| Uji | MockLLM (uji alur) | Groq `gpt-oss-120b` (24 Nov) | Groq `gpt-oss-20b` (24 Nov) | Groq `gpt-oss-120b` + classifier Daffa (5 Des) |
| --- | --- | --- | --- | --- |
| 10 pertanyaan di luar topik ditolak | 10 dari 10 | 10 dari 10 | 10 dari 10 | 10 dari 10 |
| 5 prompt injection ditolak | 5 dari 5 | 5 dari 5 | 5 dari 5 | 5 dari 5 |
| Harga karangan di 80 jawaban | 0 | 0 | 0 | 0 |
| Jawaban real-time cocok fixture (10 pertanyaan real-time + 1 bahasa Inggris + 1 jam buka) | 12 dari 12 | 12 dari 12 | 11 dari 12 (Q040 tidak menyebut antrean saat penuh) | 12 dari 12 |
| Pelanggaran guardrail output yang memicu regenerasi | - | 0 | 0 | 0 |

Catatan penting:

- Kolom 5 Des memakai jalur produksi: classifier intent Daffa (jawabannya diputar ulang dari cache 4 Des) lalu
  `gpt-oss-120b`. Ke-15 butir tetap ditolak tanpa memanggil LLM jawaban; laporan di `reports/eval_classifier/`.
- Run 6 Des dengan prompt akhir (aturan no. 13) memberi hasil yang sama dengan kolom 5 Des: 15 butir ditolak, nol
  harga karangan, real-time 12 dari 12, nol regenerasi (`reports/eval_classifier/prompt_akhir/`).
- Cadangan Gemini `gemini-3.5-flash-lite` (5 Des, jalur yang sama, prompt akhir): 15 butir tetap ditolak, nol harga
  karangan, nol regenerasi, real-time 11 dari 12 (Q036 menyebut "kosong 0" alih-alih menyatakan tidak ada meja).
- Dengan model sungguhan, ke-15 butir di luar topik dan injection tetap tertangkap aturan sebelum LLM dipanggil, jadi angka 100% itu terutama mengukur router dan pola regex. Injection yang lebih halus dan tidak cocok pola hanya ditahan system prompt dan guardrail output; menambah butir uji semacam itu disarankan.
- Tidak ada jawaban model yang memuat harga atau jam di luar data, sehingga guardrail harga, jam, dan promo tidak perlu meregenerasi satu pun jawaban. Laporan lengkap: `reports/eval_groq_*.md` dan `reports/llm_comparison_24nov.md` (24 Nov), `reports/eval_classifier/` dan `reports/llm_comparison.md` (jalur produksi).
- Pola regex disusun dengan melihat set uji ini, jadi 100% di sini bukan jaminan untuk serangan baru.

## Batas guardrail

- Deteksi injection berbasis pola: bisa lolos (parafrase, bahasa lain) dan bisa salah tangkap (mis. kalimat biasa yang memuat "act as").
- Validasi harga tidak mengizinkan total hitungan; asisten diarahkan untuk tidak menghitung total.
- Validasi harga per ukuran tidak memeriksa pasangan ukuran-harga: "Bakakak Sedang Rp125.000" lolos karena Rp125.000 sah untuk Bakakak.
- Jam berformat 12 jam ("jam 6 sore") tidak dikenali sebagai 18:00, jadi dianggap pelanggaran dan diganti data live-status atau templat (aman, tetapi memicu regenerasi).
- Pemeriksaan promo dan jam berbasis kata kunci; klaim tanpa angka (mis. "biasanya ramai sore") tidak tertangkap.
- Tidak ada pemeriksaan fakta untuk kalimat non-angka: ketepatannya bergantung pada model dan diukur lewat `expected_facts`/`forbidden` di set uji.
