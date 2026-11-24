"""Endpoint milik Daffa: analisis survei (sentimen + kategori) dan intent classifier.

MASIH DUMMY berbasis aturan sederhana. Minggu 2 diganti model asli (LLM few-shot, lalu dibandingkan IndoBERT).
"""

import re

from fastapi import APIRouter

from ..schemas import IntentRequest, IntentResponse, SurveyAnalyzeRequest, SurveyAnalyzeResponse

router = APIRouter()


@router.post("/survey/analyze", response_model=SurveyAnalyzeResponse, tags=["Survei"],
             summary="Analisis sentimen dan kategori komentar survei (dummy, pemilik: Daffa)")
def survey_analyze(body: SurveyAnalyzeRequest) -> SurveyAnalyzeResponse:
    # Dummy: sentimen dari rating bintang, kategori dari sub-rating yang rendah (<= 2)
    sentimen = "positif" if body.rating >= 4 else "netral" if body.rating == 3 else "negatif"
    kategori = [nama for nama, nilai in (("rasa", body.rating_rasa),
                                         ("waktu_tunggu", body.rating_waktu_tunggu),
                                         ("pelayanan", body.rating_pelayanan)) if nilai is not None and nilai <= 2]
    return SurveyAnalyzeResponse(sentimen=sentimen, kategori=kategori or ["lainnya"],
                                 skor_sentimen=round(body.rating / 5, 2), model_versi="dummy")


_ATURAN = [
    ("status_antrean_meja", r"meja|antre|antri|tunggu|penuh|kosong|ramai|space"),
    ("cara_pesan_bayar", r"bayar|qris|split|tagihan|bill|pesan|order|booking|reservasi"),
    ("menu_harga", r"harga|menu|berapa|makan|minum|bakakak|nila|karedok|sambal|pedas"),
    ("info_outlet", r"alamat|lokasi|jam buka|buka|tutup|parkir|mushola|wifi|instagram|whatsapp|wa\b"),
]


@router.post("/intent", response_model=IntentResponse, tags=["Asisten"],
             summary="Klasifikasi maksud pertanyaan pelanggan (dummy, pemilik: Daffa)")
def intent(body: IntentRequest) -> IntentResponse:
    teks = body.text.lower()
    for nama, pola in _ATURAN:
        if re.search(pola, teks):
            return IntentResponse(intent=nama, confidence=0.7, model_versi="dummy")
    return IntentResponse(intent="di_luar_topik", confidence=0.5, model_versi="dummy")
