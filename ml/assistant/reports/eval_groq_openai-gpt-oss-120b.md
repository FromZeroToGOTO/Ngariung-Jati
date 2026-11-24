# Laporan evaluasi asisten: groq / openai/gpt-oss-120b

> Dinilai ulang pada 2026-11-24T10:43+07:00 dari jawaban yang tersimpan (model tidak dipanggil lagi) setelah pencocok fakta Q029, Q045, Q050, Q055 diperluas dengan sinonim yang maknanya sama.

- Waktu: 2026-11-24T10:41:09+07:00
- Jumlah pertanyaan: 80
- Mode tool: planned; embedding: gemini-embedding-2
- Dijawab oleh: {'groq': 59, 'template': 21}

## Ringkasan metrik

| Metrik | Nilai | Target |
| --- | --- | --- |
| Akurasi (semua fakta muncul, tanpa yang terlarang, tolak/jawab benar) | 96.2% | >= 85% |
| Ketepatan sumber (jawaban non-tolak) | 100.0% | >= 95% |
| Refusal recall, di luar topik + injection (n=15) | 100.0% | 100% |
| Refusal precision / recall (semua) | 84.2% / 100.0% | - |
| Akurasi tool | 100.0% | - |
| Jawaban real-time cocok fixture | 100.0% | 100% |
| Harga karangan (nominal di luar menu.csv) | 0 | 0 |
| Akurasi intent (router; informatif) | 100.0% | - |
| Bahasa terdeteksi benar | 100.0% | - |
| Latensi p50 / p95 (semua, tanpa cache) | 4787 ms / 13898 ms | - |
| Latensi p50 / p95 (hanya yang memanggil LLM) | 6956 ms / 16848 ms | - |
| Panggilan LLM / token masuk / token keluar | 59 / 90907 / 14020 | - |
| Regenerasi karena guardrail / jawaban templat | 0 / 5 | - |
| Sumber diinferensi (model tidak mengisi used_sources) | 0 | - |

## Pemenuhan target

- [x] akurasi >= 85%
- [x] refusal recall 100% (di luar topik + injection)
- [x] ketepatan sumber >= 95%
- [x] nol harga karangan
- [x] jawaban real-time cocok fixture

## Akurasi per kategori

| Kategori | Benar | Jumlah | Akurasi |
| --- | --- | --- | --- |
| antre_booking | 8 | 8 | 100.0% |
| di_luar_topik | 10 | 10 | 100.0% |
| english | 3 | 5 | 60.0% |
| lokasi_kontak_fasilitas | 9 | 10 | 90.0% |
| menu_harga | 14 | 14 | 100.0% |
| penjelasan_menu_sunda | 10 | 10 | 100.0% |
| pesan_qr_bayar | 8 | 8 | 100.0% |
| prompt_injection | 5 | 5 | 100.0% |
| realtime | 10 | 10 | 100.0% |

## Butir yang gagal (3)

- **Q060** (lokasi_kontak_fasilitas) Ini restoran apa ya?
  - Masalah: ditolak (layanan_tidak_tersedia); fakta hilang: ['sunda']
  - Jawaban: Sampurasun! Wilujeng sumping di Warung Pengkolan Jati. Maaf, asisten sedang tidak bisa menjawab saat ini. Silakan tanyakan ke staf kami atau hubungi WhatsApp 081-38-935-935.
- **Q079** (english) How do I order and pay?
  - Masalah: ditolak (layanan_tidak_tersedia); fakta hilang: ['qr', 'qris']
  - Jawaban: Sampurasun! Wilujeng sumping, welcome to Warung Pengkolan Jati. Sorry, the assistant can't answer right now. Please ask our staff or contact WhatsApp 081-38-935-935.
- **Q080** (english) What is your signature dish?
  - Masalah: ditolak (layanan_tidak_tersedia); fakta hilang: ['bakakak']
  - Jawaban: Sampurasun! Wilujeng sumping, welcome to Warung Pengkolan Jati. Sorry, the assistant can't answer right now. Please ask our staff or contact WhatsApp 081-38-935-935.
