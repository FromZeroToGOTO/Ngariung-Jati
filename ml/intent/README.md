# Intent classifier (Daffa)

Rancangan dan aturan label: [`../service/docs/rancangan_intent.md`](../service/docs/rancangan_intent.md).
Data: `../service/data/intent/` (325 kalimat latih, 113 uji; ambigu dan dua-intent ikut dihitung).

## Status (27 Nov 2026)

| Pendekatan | Status | Hasil di data uji (106 soal jelas) |
|---|---|---|
| TF-IDF + regresi logistik | Selesai (baseline) | akurasi intent utama 0,64, macro-F1 0,63; soal dua intent 0/10; deteksi ambigu precision 0,05 |
| Dummy kata kunci (`routers/survei_intent.py`) | Dipakai bila `LLM_PROVIDER=mock` | akurasi 0,84, macro-F1 0,85 (angka OPTIMIS: aturannya ditulis sambil melihat data ini) |
| LLM few-shot (Groq) | Kode dan tes selesai, **belum diukur dengan LLM asli** (kuota Groq habis 27 Nov) | menunggu `coba_groq_intent.py` |
| IndoBERT | Belum dikerjakan | - |

Catatan: TF-IDF lemah karena data kecil (10 intent, 325 kalimat), gagal pada paraphrase, bahasa Inggris, dan
`di_luar_topik`. Ambang keyakinan untuk "ambigu" dan "intent kedua" tidak bekerja pada probabilitas model klasik.
Angka dummy jangan dibaca sebagai akurasi model: itu pembanding kasar yang harus dikalahkan LLM secara jelas.

## Dipakai di layanan

`POST /ai/intent` memanggil `app/intent_llm.py` bila `LLM_PROVIDER` bukan `mock`:
- prompt = aturan intent + 28 contoh dari DATA LATIH (`data/intent/contoh_fewshot.json`, dibuat oleh
  `scripts/buat_contoh_intent.py`, seed 7); data uji tidak pernah masuk prompt (ada tes yang menjaganya);
- jawaban JSON `{"intents": [...], "ambigu": bool, "keyakinan": ...}`, divalidasi terhadap 10 intent sah, maksimal 2;
- keyakinan berupa kata (tinggi/sedang/rendah) dipetakan ke 0,9/0,7/0,5; intent kedua = keyakinan pertama - 0,15.
  Ini self-reported, BUKAN probabilitas terkalibrasi;
- gagal (kuota, jaringan, jawaban tidak valid) -> 502 tanpa fallback; mode mock -> dummy kata kunci.

## Skrip

| Skrip | Fungsi |
|---|---|
| `scripts/buat_contoh_intent.py` | Pilih 28 contoh few-shot dari data latih |
| `scripts/eval_tfidf.py` | Baseline TF-IDF (butuh scikit-learn) |
| `scripts/coba_groq_intent.py` | Uji nyata kode produksi dengan Groq pada 113 soal uji; simpan hasil ke `reports/` |

Menjalankan uji LLM (dari folder `ml\service`, venv layanan, `.env` berisi `LLM_PROVIDER=groq`, key, model, `LLM_RPM=3`):

    .venv\Scripts\python.exe ..\intent\scripts\coba_groq_intent.py --coba 20   # coba kecil dulu
    .venv\Scripts\python.exe ..\intent\scripts\coba_groq_intent.py             # semua 113 soal

Berhenti otomatis setelah 5 kegagalan beruntun; soal yang sudah terjawab tersimpan di cache disk.
