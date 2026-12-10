import re

import pytest

from sumping_ai.assistant.guardrails import check_clock_times, check_promo
from sumping_ai.config import ConfigError, load_settings
from sumping_ai.kb.build_index import KnowledgeIndex, build_chunks, info_chunks
from sumping_ai.kb.menu import MenuCatalog, category_label, format_rupiah, parse_variant_prices, variant_label
from sumping_ai.kb.retriever import CATEGORY_KEYWORDS, TOPIC_KEYWORDS, Retriever
from sumping_ai.llm.client import EmbedderTidakTersedia, LLMClient, MockLLM
from tests.conftest import make_settings


# --------------------------------------------------------------------------- config
def test_defaults_are_offline_and_app_name_is_sumping():
    cfg = load_settings({})
    assert cfg.app_name == "Sumping.ai"
    assert (cfg.llm_provider, cfg.embed_provider, cfg.live_status_mode) == ("mock", "mock", "mock")
    assert cfg.max_input_chars == 500 and cfg.session_max_turns == 6 and cfg.session_ttl_minutes == 30
    assert cfg.gemini_model == "" and cfg.groq_model == ""  # nama model tidak di-hardcode
    assert cfg.backend_base_url == "http://localhost:3000" and cfg.live_status_path == "/api/v1/internal/live-status"
    assert cfg.whatsapp_link == "https://wa.me/628138935935"


def test_api_keys_follow_backend_env_names_with_legacy_fallback():
    cfg = load_settings({"AI_SERVICE_API_KEY": "masuk", "INTERNAL_API_KEY": "keluar"})
    assert (cfg.ai_api_key, cfg.backend_api_key) == ("masuk", "keluar")
    legacy = load_settings({"AI_API_KEY": "lama", "BACKEND_API_KEY": "lama-backend"})
    assert (legacy.ai_api_key, legacy.backend_api_key) == ("lama", "lama-backend")
    both = load_settings({"AI_SERVICE_API_KEY": "baru", "AI_API_KEY": "lama"})
    assert both.ai_api_key == "baru"


def test_invalid_values_raise():
    for env in ({"LLM_PROVIDER": "openai"}, {"LLM_FALLBACK_PROVIDER": "x"}, {"LIVE_STATUS_MODE": "ftp"},
                {"ASSISTANT_TOOL_MODE": "auto"}, {"LLM_RPM": "banyak"}):
        with pytest.raises(ConfigError):
            load_settings(env)


def test_embed_provider_follows_gemini_key():
    assert load_settings({"LLM_PROVIDER": "groq", "GEMINI_API_KEY": "k"}).embed_provider == "gemini"
    assert load_settings({"LLM_PROVIDER": "groq"}).embed_provider == "mock"
    assert load_settings({"LLM_PROVIDER": "mock", "GEMINI_API_KEY": "k"}).embed_provider == "mock"
    assert load_settings({"RETRIEVAL_MIN_SCORE": "0.4"}).effective_min_score == 0.4


# --------------------------------------------------------------------------- katalog menu
def test_catalog_has_53_items_and_size_prices_from_backend_seed(catalog):
    """Harga per ukuran sama dengan api/src/db/seeds/04_menu.js (konfirmasi tim 22 Nov 2026)."""
    assert len(catalog.items) == 53 and all(item.prices for item in catalog.items)
    sized = {i.nama for i in catalog.items if i.has_size_prices}
    assert sized == {"Bakakak Ayam Kampung", "Nila Bakar", "Nila Cobek", "Nila Goreng"}
    assert catalog.by_id["M03"].variants == (("Sedang", 120000), ("Besar", 125000))
    assert catalog.by_id["M03"].price_text == "Sedang Rp120.000 / Besar Rp125.000 per ekor"
    assert catalog.by_id["M04"].price_text == "Sedang Rp50.000 / Besar Rp85.000 per ekor"
    assert catalog.by_id["D19"].price_text == "Rp15.000 per gelas" and catalog.by_id["D19"].prices == {15000}
    assert catalog.by_id["M11"].harga == 25000 and catalog.by_id["M11"].price_text == "Rp25.000 per porsi"
    assert format_rupiah(32500) == "Rp32.500" and {32500, 120000, 125000, 50000, 85000} <= catalog.prices


def test_menu_names_match_backend_seed(catalog):
    assert catalog.by_name("kopi susu panas").id == "D13" and catalog.by_name("Kopi Susu") is None
    assert catalog.by_name("Bakakak Ayam Kampung").id == "M03"


def test_backend_category_codes_and_pipe_variants_are_shown_readably(tmp_path):
    """menu.csv tim data memakai kode kategori backend (`aneka_gorengan`) dan varian `Sedang|Besar`."""
    path = tmp_path / "menu.csv"
    path.write_text("id,nama,kategori,varian,harga,varian_harga,satuan\n"
                    "G01,Bala-bala,aneka_gorengan,,12000,,4 pcs\n"
                    "M04,Nila Bakar,makanan,Sedang|Besar,,Sedang=50000;Besar=85000,ekor\n", encoding="utf-8")
    catalog = MenuCatalog.load(path)
    assert catalog.categories == ["Aneka Gorengan", "Makanan"]
    assert catalog.by_id["M04"].varian == "Sedang / Besar"
    assert catalog.by_id["M04"].price_text == "Sedang Rp50.000 / Besar Rp85.000 per ekor"
    assert catalog.by_id["G01"].price_text == "Rp12.000 per 4 pcs"
    assert category_label("Aneka Gorengan") == "Aneka Gorengan" and variant_label("Es/Panas") == "Es/Panas"


def test_variant_prices_must_be_well_formed():
    assert parse_variant_prices("Es=15000;Panas=15000") == (("Es", 15000), ("Panas", 15000))
    assert parse_variant_prices("") == ()
    for bad in ("Sedang:120000", "Sedang=seratus", "=5000"):
        with pytest.raises(ValueError, match="varian_harga"):
            parse_variant_prices(bad, "M03")


def test_all_descriptions_are_marked_unverified(settings):
    import csv
    with open(settings.menu_descriptions_path, encoding="utf-8") as fh:
        rows = list(csv.DictReader(fh))
    assert len(rows) == 53 and all(r["perlu_dicek"] == "true" for r in rows)
    assert all(1 <= len(r["deskripsi"].split()) <= 40 for r in rows)


def test_find_exact_prefers_longest_name(catalog):
    names = [item.nama for item, _ in catalog.find_exact("Nasi Tutug Oncom dan Karedok, plus nasi")]
    assert names == ["Nasi Tutug Oncom", "Karedok", "Nasi"]
    assert [i.nama for i, _ in catalog.find_exact("bakakak")] == ["Bakakak Ayam Kampung"]  # kata khas tunggal
    assert catalog.find_exact("nila yang mana?") == []  # "nila" menunjuk tiga menu, tidak pasti


def test_find_handles_keywords_spelling_variants_and_typos(catalog):
    assert {m.item.id for m in catalog.find("ada belut?")} == {"M10", "M11"}
    assert [m.item.nama for m in catalog.find("sambal terasi")][0] == "Sambel Terasi"
    assert [m.item.id for m in catalog.find("harga bakakk berapa")] == ["M03"]
    assert catalog.find("cuaca hari ini panas") == []
    assert [i.nama for i in catalog.match_name("cobek belut")] == ["Cobek Belut"]
    assert catalog.match_name("pizza") == []


# --------------------------------------------------------------------------- chunk
def test_one_chunk_per_menu_item_and_per_info_topic(settings):
    chunks = build_chunks(settings)
    by_type = {}
    for chunk in chunks:
        by_type.setdefault(chunk.metadata["type"], []).append(chunk)
    assert len(by_type["menu_item"]) == 53 and len(by_type["menu_list"]) == 5
    assert len(by_type["info"]) == len(info_chunks(settings.restaurant_info_path)) >= 12
    assert len({c.id for c in chunks}) == len(chunks)
    item = next(c for c in chunks if c.id == "menu:M11")
    assert item.metadata == {"source": "menu.csv", "item_id": "M11", "kategori": "Makanan", "type": "menu_item"}
    assert "Rp25.000" in item.text and "Cobek Belut" in item.text and item.ref == "menu.csv#M11"
    info = next(c for c in chunks if c.id == "info:jam-buka")
    assert info.metadata["source"] == "restaurant_info.md" and info.metadata["topic"] == "jam-buka"
    assert "data real-time" in info.text and "081-38-935-935" in info.text
    assert check_clock_times(info.text) == []  # jam buka tidak ditulis di dokumen; datangnya dari live-status
    assert "BELUM_DIKONFIRMASI" in next(c for c in chunks if c.id == "info:area-dan-kapasitas").text


def test_size_priced_chunks_list_every_size_and_internal_tags_are_hidden(settings):
    chunks = {c.id: c for c in build_chunks(settings)}
    assert "Harga: Sedang Rp120.000 / Besar Rp125.000 per ekor" in chunks["menu:M03"].text
    for item_id in ("M04", "M05", "M06"):
        text = chunks[f"menu:{item_id}"].text
        assert "Sedang Rp50.000 / Besar Rp85.000" in text and "±300 gr" in text
    assert "Rp120.000" in chunks["info:harga-per-ukuran"].text
    assert all("perlu_dicek" not in c.text for c in chunks.values())


def test_unconfirmed_menu_content_stays_out_of_the_kb(settings):
    """Isi Cimplung belum dikonfirmasi PIC (README, eval Q022): bahannya tidak boleh masuk KB lewat tag atau varian,
    juga saat menu.csv diganti versi baru dari tim data."""
    chunks = build_chunks(settings)
    text = next(c for c in chunks if c.id == "menu:M22").text
    assert not re.search(r"\b(ubi|singkong|gula aren)\b", text, re.IGNORECASE)
    # Penanda yang ditangani aturan 4 prompt; hanya untuk menu bertag perlu_dicek
    assert "BELUM_DIKONFIRMASI" in text
    assert "BELUM_DIKONFIRMASI" not in next(c for c in chunks if c.id == "menu:M11").text


def test_keyword_maps_point_to_existing_chunks(settings):
    ids = {c.id for c in build_chunks(settings)}
    assert all(f"info:{slug}" in ids for slug in TOPIC_KEYWORDS)
    assert all(f"menulist:{slug}" in ids for slug in CATEGORY_KEYWORDS)


# --------------------------------------------------------------------------- index
@pytest.fixture
def fresh_index(tmp_path, home):
    cfg = make_settings(home).with_overrides(home=tmp_path)
    (tmp_path / "data").mkdir()
    for name in ("menu.csv", "menu_descriptions.csv", "restaurant_info.md"):
        (tmp_path / "data" / name).write_bytes((home / "data" / name).read_bytes())
    llm = LLMClient(MockLLM())
    return cfg, llm, KnowledgeIndex(cfg, llm)


def test_build_index_is_idempotent(fresh_index):
    cfg, llm, index = fresh_index
    first = index.build()
    assert first["added"] == first["total"] == index.count() and first["unchanged"] == 0
    second = index.build()
    assert (second["added"], second["updated"], second["deleted"]) == (0, 0, 0)
    assert second["unchanged"] == second["total"] == index.count()


def test_retriever_syncs_existing_index_with_changed_kb_file(fresh_index):
    """Perubahan restaurant_info.md (mis. PIN meja, 30 Nov) harus sampai ke index yang sudah ada. Dulu index hanya
    dibangun saat kosong, padahal di produksi index tersimpan di volume dan scripts/build_kb.py tidak ada di image."""
    cfg, llm, index = fresh_index
    index.build()
    info = cfg.restaurant_info_path
    info.write_text(info.read_text(encoding="utf-8").replace("Setelah duduk,", "Uji sinkron. Setelah duduk,"),
                    encoding="utf-8")
    retriever = Retriever(cfg, llm)
    tersimpan = retriever.index._collection.get(ids=["info:cara-memesan"], include=["documents", "metadatas"])
    assert "Uji sinkron." in tersimpan["documents"][0]
    assert tersimpan["metadatas"][0]["content_hash"] == retriever.chunks["info:cara-memesan"].content_hash
    assert retriever.index.count() == len(retriever.chunks)


def test_build_index_updates_changed_and_removes_stale_chunks(fresh_index):
    cfg, llm, index = fresh_index
    chunks = build_chunks(cfg)
    index.build(chunks)
    changed = [type(chunks[0])(chunks[0].id, chunks[0].text + " (revisi)", chunks[0].metadata)] + chunks[1:-1]
    stats = index.build(changed)
    assert (stats["added"], stats["updated"], stats["deleted"]) == (0, 1, 1)
    assert index.count() == len(chunks) - 1


# --------------------------------------------------------------------------- retriever
@pytest.fixture(scope="module")
def retriever(settings):
    return Retriever(settings, LLMClient(MockLLM()))


def test_retriever_finds_menu_item_and_info_topic(retriever):
    hits = retriever.search("Berapa harga Cobek Belut?")
    assert hits[0].ref == "menu.csv#M11" and hits[0].as_source() == {"source": "menu.csv", "id": "M11"}
    assert retriever.search("alamat restoran di mana?")[0].ref == "restaurant_info.md#alamat-dan-lokasi"
    assert retriever.search("minuman apa saja?")[0].ref == "menu.csv#daftar-menu-minuman"
    assert len(retriever.search("menu apa saja yang paling laris?", k=3)) <= 3


def test_pin_question_finds_ordering_topic(retriever):
    # PIN kunjungan untuk QR meja (sejak 30 Nov) dijelaskan di topik "Cara memesan"
    assert "info:cara-memesan" in retriever.lexical("lupa PIN meja")
    assert "PIN 4 angka" in retriever.chunks["info:cara-memesan"].text
    assert "info:cara-memesan" not in retriever.lexical("pintunya sebelah mana")  # "pintu" bukan "pin"


@pytest.mark.parametrize("question, topic", [
    # Fitur pelanggan yang ditambahkan tim 30 Nov–1 Des (pajak, hapus menu, panggil pelayan, ulasan menu) dan
    # pre-order yang sudah ada sejak minggu 1 tetapi belum dijelaskan di KB.
    ("Harganya sudah termasuk pajak belum?", "pajak-dan-biaya-tambahan"),
    ("ada service charge?", "pajak-dan-biaya-tambahan"),
    ("saya salah pencet, bisa hapus menu?", "menghapus-atau-membatalkan-pesanan"),
    ("gimana cara batalin pesanan?", "menghapus-atau-membatalkan-pesanan"),
    ("cara panggil pelayan gimana?", "memanggil-pelayan"),
    ("di mana kasih ulasan menu?", "survei-dan-ulasan-menu"),
    ("bisa pre-order sambil antre?", "pesan-sambil-antre-pre-order"),
    ("bakakak cukup untuk berapa orang?", "porsi-untuk-rombongan"),
    # Perubahan aplikasi 7–10 Des: QRIS warung diperiksa kasir, pre-order dikirim dari meja, cek booking, gabung meja.
    ("sudah transfer lewat gopay tapi belum lunas", "pembayaran"),
    ("pre-order saya belum dikirim ke dapur", "pesan-sambil-antre-pre-order"),
    ("kode booking saya hilang", "booking"),
    ("meja bisa digabung buat 30 orang?", "area-dan-kapasitas"),
])
def test_new_customer_features_find_their_topic(retriever, question, topic):
    assert f"info:{topic}" in retriever.chunks  # slug judul di restaurant_info.md sama dengan kunci TOPIC_KEYWORDS
    assert f"info:{topic}" in retriever.lexical(question)


def test_cancel_order_keywords_do_not_catch_booking_or_queue(retriever):
    for question in ("bisa batal booking?", "cara membatalkan antrean", "nggak jadi datang, gimana?"):
        assert "info:menghapus-atau-membatalkan-pesanan" not in retriever.lexical(question)


def test_every_topic_keyword_slug_exists(retriever):
    assert {f"info:{slug}" for slug in TOPIC_KEYWORDS} <= set(retriever.chunks)


def test_info_chunks_pass_output_guardrails(settings):
    # Teks KB dikutip LLM apa adanya: jam di luar data real-time dan angka persen (dianggap promo) akan ditolak.
    for chunk in info_chunks(settings.restaurant_info_path):
        assert check_clock_times(chunk.text) == [], chunk.id
        assert check_promo(chunk.text) == [], chunk.id


def test_booking_and_best_seller_follow_pic_answers(settings):
    chunks = {c.id: c for c in info_chunks(settings.restaurant_info_path)}
    booking = chunks["info:booking"].text
    assert "BELUM_DIKONFIRMASI" not in booking and "libur nasional" in booking and "tidak menerima booking" in booking
    best = chunks["info:menu-andalan-dan-terlaris"].text
    assert "Cimplung" in best and "Ayam Goreng Bawang" in best  # jawaban PIC no. 8 (docs/info-pic.md)
    catalog = MenuCatalog.load(settings.menu_path, settings.menu_descriptions_path)
    assert {i.nama for i in catalog.items if i.terlaris} >= {"Cimplung", "Ayam Goreng Bawang", "Bakakak Ayam Kampung"}


def test_kb_follows_the_ordering_and_payment_changes_of_7_10_dec(settings):
    # Revisi tim 7–10 Des (docs/kontrak-api.md bagian B, D, F, G, H): tagihan sekali bayar tanpa split bill, QRIS
    # statis warung yang dikonfirmasi kasir, pre-order dikirim pelanggan dari meja, cek booking, gabung sampai 10 meja.
    chunks = {c.id: c.text for c in info_chunks(settings.restaurant_info_path)}
    pay = chunks["info:pembayaran"]
    assert "sekaligus" in pay and "tidak bisa dibagi" in pay and "Saya sudah bayar" in pay and "dikonfirmasi kasir" in pay
    assert "simulasi" not in pay.lower() and "secara rata atau per menu" not in pay
    assert "dibagi" not in chunks["info:pajak-dan-biaya-tambahan"]
    pre_order = chunks["info:pesan-sambil-antre-pre-order"]
    assert "PIN" in pre_order and "persetujuan pelanggan" in pre_order and "pelayan mengonfirmasinya" not in pre_order
    assert "Cek booking" in chunks["info:booking"] and "nomor HP" in chunks["info:booking"]
    assert "paling banyak 10 meja" in chunks["info:area-dan-kapasitas"]
    assert "bagian tagihan" not in chunks["info:cara-memesan"]


def test_retriever_returns_empty_below_threshold(retriever):
    assert retriever.search("Siapa presiden Indonesia sekarang?") == []
    assert retriever.search("Jelaskan teori relativitas umum Einstein") == []
    assert retriever.search("   ") == []


def test_threshold_controls_vector_hits(retriever):
    question = "tempat makan keluarga besar"  # tanpa kata kunci leksikal
    assert retriever.lexical(question) == {}
    assert retriever.search(question, min_score=0.99) == []
    assert len(retriever.search(question, min_score=0.0)) > 0


def test_retriever_survives_embedding_failure(settings):
    class Broken(MockLLM):
        def _embed(self, texts, task):
            if task == "query":
                raise RuntimeError("embedding mati")
            return super()._embed(texts, task)

    broken = Retriever(settings, LLMClient(MockLLM(), embedder=Broken(max_retries=0)))
    assert broken.search("harga karedok")[0].ref == "menu.csv#M23"  # leksikal tetap jalan


def test_retriever_survives_index_build_failure(tmp_path, home):
    """K1: embedding salah konfigurasi saat index pertama kali dibangun. Dulu LLMError dari index.build() membuat
    build_assistant() gagal, sehingga /ai/assistant/chat menjawab 500."""
    cfg = make_settings(home).with_overrides(home=tmp_path)  # index baru yang masih kosong
    (tmp_path / "data").mkdir()
    for name in ("menu.csv", "menu_descriptions.csv", "restaurant_info.md"):
        (tmp_path / "data" / name).write_bytes((home / "data" / name).read_bytes())
    llm = LLMClient(MockLLM(), embedder=EmbedderTidakTersedia("GEMINI_EMBED_MODEL belum diisi"))
    retriever = Retriever(cfg, llm)
    assert retriever.index.count() == 0
    assert retriever.search("harga karedok")[0].ref == "menu.csv#M23"  # leksikal tetap jalan
