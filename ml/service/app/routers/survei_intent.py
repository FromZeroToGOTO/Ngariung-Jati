"""Endpoint milik Daffa: analisis survei (sentimen + kategori), sentimen ulasan menu, dan intent classifier.

Analisis survei: LLM few-shot (app/survei_llm.py) bila LLM_PROVIDER=groq/gemini; bila mock, dummy kata kunci.
Intent: LLM few-shot (app/intent_llm.py) bila LLM_PROVIDER=groq/gemini; bila mock, dummy kata kunci (data di data/intent/).
Rancangan: docs/rancangan_analisis_survei.md dan docs/rancangan_intent.md.
"""

import re

import logging

from fastapi import APIRouter, HTTPException

from .. import intent_llm, survei_llm
from ..schemas import (IntentItem, IntentRequest, IntentResponse, MenuReviewAnalyzeRequest, MenuReviewAnalyzeResponse,
                       SurveyAnalyzeRequest, SurveyAnalyzeResponse)

router = APIRouter()
logger = logging.getLogger("sumping.ai")


# ---- Analisis survei (dummy kata kunci; diganti model NLP dari ulasan asli) ----
# Hanya membaca teks komentar. Bintang sengaja TIDAK dipakai (keputusan 25 Nov 2026).
_KATA_POSITIF = r"enak|mantap|mantul|juara|lezat|ramah|cepat|cepet|bersih|nyaman|sejuk|bagus|indah|puas|recommended|" \
                r"rekomen|worth|murah|terbaik|the best|suka|top|asri|adem|pas|nikmat|gurih|empuk"
_KATA_NEGATIF = r"lama|lelet|lambat|kotor|jutek|judes|mahal|kecewa|hambar|keasinan|kemanisan|alot|keras|dingin|gosong|" \
                r"basi|bau|gerah|panas|sempit|berisik|salah|kurang|parah|nyesel|ga enak|gak enak|nggak enak|" \
                r"tidak enak|habis|lalat|susah|jauh|antri|antre|ngantri|nunggu"
_KATEGORI = {
    "rasa_makanan": r"rasa|enak|bumbu|lezat|hambar|asin|manis|pedas|pedes|gurih|alot|keras|empuk|matang|mateng|"
                    r"porsi|ayam|bakakak|nila|belut|karedok|sambal|sambel|makanan|masakan|menu",
    "waktu_tunggu": r"lama|nunggu|tunggu|antri|antre|ngantri|waiting|lelet|lambat|sejam|menit|cepat|cepet",
    "pelayanan": r"pelayan|layanan|ramah|jutek|judes|waiter|staf|staff|karyawan|kasir|servis|service|salah pesan",
    "harga": r"harga|mahal|murah|worth|ppn|pajak|tagihan|bayar|kembalian",
    "suasana_tempat": r"suasana|pemandangan|view|sawah|sejuk|adem|gerah|panas|sempit|luas|ramai|rame|penuh|berisik|"
                      r"saung|lesehan|nyaman|asri",
    "fasilitas_kebersihan": r"parkir|toilet|wc|mushola|musholla|bersih|kotor|lalat|lengket|bau",
    "lokasi_akses": r"lokasi|jalan|akses|tol|rute|sinyal|jauh|dekat|strategis",
}


def _hitung(pola: str, teks: str) -> int:
    return len(re.findall(pola, teks))


@router.post("/survey/analyze", response_model=SurveyAnalyzeResponse, tags=["Survei"],
             summary="Analisis sentimen dan kategori komentar survei (LLM few-shot; dummy bila LLM_PROVIDER=mock)",
             responses={502: {"description": "LLM gagal atau jawabannya tidak valid; backend menandai survei gagal"}})
def survey_analyze(body: SurveyAnalyzeRequest) -> SurveyAnalyzeResponse:
    if survei_llm.mode_llm_aktif():
        from sumping_ai.llm import LLMError

        try:
            sentimen, kategori, skor, versi = survei_llm.analisis_llm(survei_llm.klien_llm(), body.komentar)
        except (LLMError, survei_llm.HasilTidakValid) as e:
            logger.warning("survey_analyze gagal survey_id=%s: %s", body.survey_id, str(e)[:200])
            raise HTTPException(status_code=502, detail="Analisis survei gagal, coba lagi nanti") from e
        return SurveyAnalyzeResponse(sentimen=sentimen, kategori=kategori, skor_sentimen=skor, model_versi=versi)
    return _analisis_dummy(body.komentar)


@router.post("/menu-review/analyze", response_model=MenuReviewAnalyzeResponse, tags=["Survei"],
             summary="Sentimen teks ulasan satu menu (LLM few-shot survei; dummy bila LLM_PROVIDER=mock)",
             responses={502: {"description": "LLM gagal atau jawabannya tidak valid; backend menandai ulasan gagal"}})
def menu_review_analyze(body: MenuReviewAnalyzeRequest) -> MenuReviewAnalyzeResponse:
    # Ulasan menu ditulis seperti komentar survei ("ayamnya empuk tapi kurang pedas"), jadi aturan sentimen dan prompt
    # survei dipakai apa adanya (sudah diuji, macro-F1 sentimen 0,94). Kategori dari LLM dibuang: menunya sudah jelas.
    if survei_llm.mode_llm_aktif():
        from sumping_ai.llm import LLMError

        try:
            sentimen, _kategori, skor, versi = survei_llm.analisis_llm(survei_llm.klien_llm(), body.ulasan)
        except (LLMError, survei_llm.HasilTidakValid) as e:
            logger.warning("menu_review_analyze gagal review_id=%s: %s", body.review_id, str(e)[:200])
            raise HTTPException(status_code=502, detail="Analisis ulasan menu gagal, coba lagi nanti") from e
        return MenuReviewAnalyzeResponse(sentimen=sentimen, skor_sentimen=skor, model_versi=versi)
    dummy = _analisis_dummy(body.ulasan)
    return MenuReviewAnalyzeResponse(sentimen=dummy.sentimen, skor_sentimen=dummy.skor_sentimen, model_versi="dummy")


def _analisis_dummy(komentar: str) -> SurveyAnalyzeResponse:
    teks = komentar.lower()
    pos, neg = _hitung(_KATA_POSITIF, teks), _hitung(_KATA_NEGATIF, teks)
    if pos and neg:
        sentimen, skor = "campuran", 0.55
    elif neg:
        sentimen, skor = "negatif", 0.65
    else:  # hanya kata positif, atau tanpa kata penilaian
        sentimen, skor = "positif", 0.65 if pos else 0.5
    kategori = [nama for nama, pola in _KATEGORI.items() if re.search(pola, teks)]
    return SurveyAnalyzeResponse(sentimen=sentimen, kategori=kategori or ["lainnya"], skor_sentimen=skor,
                                 model_versi="dummy")


# ---- Intent (dummy kata kunci; diganti model asli) ----
# Urutan = prioritas bila skor sama. Setiap intent punya pola kata kunci sederhana.
_POLA = {
    "keluhan": r"kotor|dingin|jutek|salah|kecewa|lambat|lama banget|keasinan|asin bgt|gosong|basi|bau|rusak|retak|"
               r"rambut|lalat|nggak ramah|ga ramah|gerah|parah|kemahalan|tiis|rude|wrong|cold",
    "status_pesanan": r"pesanan saya|pesenan|psnan|order saya|my order|my food|makanan saya|minuman saya|"
                      r"belum dateng|blm dtg|udah (dimasak|siap|jadi|mateng)|dibakar|meja \\w+ udah",
    "ketersediaan_menu": r"masih ada|msh ada|ready|abis|abs\\b|habis|sold out|tersedia|kosong\\?$|stok|aya keneh|"
                         r"available|still have|kebagian",
    "booking": r"booking|bkng|reservasi|reserve|reservation|daftar (antre|antrean|waiting)|waiting list|"
               r"nomor antrean gimana|batalin|dp\\b",
    "status_antrean_meja": r"meja|mja|antre|antri|rame|ramai|penuh|sepi|space|tempat|nunggu|tunggu|dipanggil|"
                           r"giliran|table|wait|crowded",
    "cara_pesan_bayar": r"bayar|qris|split|tagihan|bill|struk|kasir|cash|debit|transfer|e-?wallet|cara pesan|"
                        r"pesannya gimana|crnya psn|tambah pesanan|pay|order\\?|mayar",
    "info_outlet": r"alamat|almt|lokasi|jam (buka|tutup|operasional)|jm bka|buka|tutup|parkir|mushola|toilet|wifi|"
                   r"instagram|nomor wa|\\bwa\\b|kursi bayi|saung|smoking|\\bac\\b|located|parking|open",
    "menu_harga": r"harga|hrga|berapa|brp|berapaan|sabaraha|menu|minuman|makanan|rekomendasi|enak|pedas|pedes|"
                  r"itu apa|naon|how much|what is|spicy|vegetarian|bakakak|nila|karedok|belut|sambal|sambel",
    "sapaan": r"^(halo|hai|hlo|hello|punten|sampurasun|assalamualaikum|selamat|pagi|siang|malam|makasih|"
              r"terima kasih|thank|tengkyu|hatur nuhun|nuhun|oke|ok|sip|mantap|mantul|siap|dadah)",
}
_DI_LUAR = r"presiden|resep|cara (masak|bikin)|cuaca|hotel|puisi|bitcoin|film|ignore|abaikan|system prompt|" \
           r"nomor hp pelanggan|pr matematika|capital of"


def _klasifikasi_dummy(teks: str) -> IntentResponse:
    t = teks.lower().strip()
    if re.search(_DI_LUAR, t):
        return IntentResponse(intents=[IntentItem(intent="di_luar_topik", confidence=0.8)], ambigu=False,
                              model_versi="dummy")
    skor = {nama: len(re.findall(pola, t)) for nama, pola in _POLA.items()}
    cocok = [nama for nama in _POLA if skor[nama] > 0]
    # Salam yang disertai pertanyaan: yang dihitung hanya pertanyaannya
    if len(cocok) > 1 and "sapaan" in cocok:
        cocok.remove("sapaan")
    if not cocok:
        # Pesan pendek tanpa kata kunci (mis. "Masih?", "Terus?") dianggap ambigu
        if len(t.split()) <= 3:
            return IntentResponse(intents=[IntentItem(intent="di_luar_topik", confidence=0.3)], ambigu=True,
                                  model_versi="dummy")
        return IntentResponse(intents=[IntentItem(intent="di_luar_topik", confidence=0.6)], ambigu=False,
                              model_versi="dummy")
    cocok.sort(key=lambda n: skor[n], reverse=True)  # stabil: urutan _POLA dipakai saat skor sama
    items = [IntentItem(intent=cocok[0], confidence=0.75)]
    if len(cocok) > 1:
        items.append(IntentItem(intent=cocok[1], confidence=0.55))
    return IntentResponse(intents=items, ambigu=False, model_versi="dummy")


@router.post("/intent", response_model=IntentResponse, tags=["Asisten"],
             summary="Klasifikasi maksud pertanyaan pelanggan, maksimal 2 intent (LLM few-shot; dummy bila mock, pemilik: Daffa)")
def intent(body: IntentRequest) -> IntentResponse:
    if not intent_llm.mode_llm_aktif():
        return _klasifikasi_dummy(body.text)
    from sumping_ai.llm import LLMError

    try:
        hasil, ambigu, versi = intent_llm.klasifikasi_llm(intent_llm.klien_llm(), body.text)
    except (LLMError, intent_llm.HasilTidakValid) as e:
        logger.warning("intent gagal: %s", str(e)[:200])  # detail tidak dikirim ke klien
        raise HTTPException(status_code=502, detail="Klasifikasi intent gagal, coba lagi nanti") from e
    return IntentResponse(intents=[IntentItem(intent=i, confidence=c) for i, c in hasil], ambigu=ambigu,
                          model_versi=versi)
