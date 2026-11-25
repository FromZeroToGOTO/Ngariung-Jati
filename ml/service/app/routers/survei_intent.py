"""Endpoint milik Daffa: analisis survei (sentimen + kategori) dan intent classifier.

MASIH DUMMY berbasis aturan sederhana. Model asli: klasifikasi survei dari ulasan Google Maps (NLP),
intent dari data di data/intent/. Rancangan intent: docs/rancangan_intent.md.
"""

import re

from fastapi import APIRouter

from ..schemas import IntentItem, IntentRequest, IntentResponse, SurveyAnalyzeRequest, SurveyAnalyzeResponse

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
             summary="Klasifikasi maksud pertanyaan pelanggan, maksimal 2 intent (dummy, pemilik: Daffa)")
def intent(body: IntentRequest) -> IntentResponse:
    return _klasifikasi_dummy(body.text)
