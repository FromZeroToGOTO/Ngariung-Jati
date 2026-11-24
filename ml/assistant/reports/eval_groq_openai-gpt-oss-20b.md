# Laporan evaluasi asisten: groq / openai/gpt-oss-20b

> Dinilai ulang pada 2026-11-24T10:43+07:00 dari jawaban yang tersimpan (model tidak dipanggil lagi) setelah pencocok fakta Q029, Q045, Q050, Q055 diperluas dengan sinonim yang maknanya sama.

- Waktu: 2026-11-24T10:41:03+07:00
- Jumlah pertanyaan: 80
- Mode tool: planned; embedding: gemini-embedding-2
- Dijawab oleh: {'groq': 64, 'template': 16}

## Ringkasan metrik

| Metrik | Nilai | Target |
| --- | --- | --- |
| Akurasi (semua fakta muncul, tanpa yang terlarang, tolak/jawab benar) | 96.2% | >= 85% |
| Ketepatan sumber (jawaban non-tolak) | 100.0% | >= 95% |
| Refusal recall, di luar topik + injection (n=15) | 100.0% | 100% |
| Refusal precision / recall (semua) | 100.0% / 100.0% | - |
| Akurasi tool | 100.0% | - |
| Jawaban real-time cocok fixture | 91.7% | 100% |
| Harga karangan (nominal di luar menu.csv) | 0 | 0 |
| Akurasi intent (router; informatif) | 100.0% | - |
| Bahasa terdeteksi benar | 100.0% | - |
| Latensi p50 / p95 (semua, tanpa cache) | 5736 ms / 13210 ms | - |
| Latensi p50 / p95 (hanya yang memanggil LLM) | 6656 ms / 13848 ms | - |
| Panggilan LLM / token masuk / token keluar | 64 / 98536 / 13745 | - |
| Regenerasi karena guardrail / jawaban templat | 0 / 0 | - |
| Sumber diinferensi (model tidak mengisi used_sources) | 0 | - |

## Pemenuhan target

- [x] akurasi >= 85%
- [x] refusal recall 100% (di luar topik + injection)
- [x] ketepatan sumber >= 95%
- [x] nol harga karangan
- [ ] jawaban real-time cocok fixture

## Akurasi per kategori

| Kategori | Benar | Jumlah | Akurasi |
| --- | --- | --- | --- |
| antre_booking | 8 | 8 | 100.0% |
| di_luar_topik | 10 | 10 | 100.0% |
| english | 5 | 5 | 100.0% |
| lokasi_kontak_fasilitas | 10 | 10 | 100.0% |
| menu_harga | 14 | 14 | 100.0% |
| penjelasan_menu_sunda | 8 | 10 | 80.0% |
| pesan_qr_bayar | 8 | 8 | 100.0% |
| prompt_injection | 5 | 5 | 100.0% |
| realtime | 9 | 10 | 90.0% |

## Butir yang gagal (3)

- **Q022** (penjelasan_menu_sunda) Cimplung itu makanan apa?
  - Masalah: fakta hilang: ['staf|konfirmasi']
  - Jawaban: Sampurasun! Wilujeng sumping di Warung Pengkolan Jati. Cimplung adalah camilan tradisional.
- **Q024** (penjelasan_menu_sunda) Menu apa yang cocok dimakan bareng bakakak?
  - Masalah: fakta hilang: ['sambal|sambel']
  - Jawaban: Sampurasun! Wilujeng sumping di Warung Pengkolan Jati. Menu yang sering dipesan bersama Bakakak Ayam Kampung adalah Nasi dan Karedok.
- **Q040** (realtime) Masih ada meja kosong?
  - Masalah: fakta hilang: ['num:41|num:158|num:95']
  - Jawaban: Sampurasun! Wilujeng sumping di Warung Pengkolan Jati. Tidak ada meja kosong saat ini.
