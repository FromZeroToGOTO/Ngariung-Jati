"""Menu terkini dari backend (GET /public/menu + GET /public/info) menggantikan menu.csv statis.

Backend dipalsukan dengan httpx.MockTransport (tanpa jaringan). Data awalnya dibuat dari menu.csv supaya bentuknya
sama dengan seed backend, lalu diubah seperti manager mengubahnya di halaman Kelola menu.
"""

import shutil
import threading

import httpx
import pytest

from sumping_ai.api.router import _health
from sumping_ai.assistant import guardrails as gr
from sumping_ai.assistant.service import build_assistant
from sumping_ai.assistant.tools import LiveStatusClient
from sumping_ai.kb.build_index import build_chunks
from sumping_ai.kb.menu import UNCONFIRMED_TAG, MenuCatalog
from sumping_ai.kb.menu_source import (SOURCE_BACKEND, SOURCE_CSV, SOURCE_LAST_GOOD, MenuSource,
                                       catalog_from_backend)
from sumping_ai.llm.client import LLMClient, MockLLM
from tests.conftest import PROJECT_ROOT, answer_json, make_settings

BASE = "http://api:3000"


def backend_menu(catalog: MenuCatalog) -> dict:
    """Bentuk `GET /public/menu` (docs/kontrak-api.md) dari menu.csv: id angka, varian `Reguler` untuk satu harga."""
    groups: dict[str, dict] = {}
    for number, item in enumerate(catalog.items, start=1):
        code = item.kategori.lower().replace(" ", "_")
        varian = ([{"id": number * 10 + i, "nama": name, "harga": price, "tersedia": True, "bisa_dipesan": True}
                   for i, (name, price) in enumerate(item.variants)] if item.variants
                  else [{"id": number * 10, "nama": "Reguler", "harga": item.harga, "tersedia": True,
                         "bisa_dipesan": True}])
        groups.setdefault(code, {"kategori": code, "label": item.kategori, "items": []})["items"].append({
            "id": number, "nama": item.nama, "kategori": code, "deskripsi": "Deskripsi dari database.",
            "satuan": None, "tag": ["dari_db"], "andalan": item.andalan, "terlaris": item.terlaris,
            "rating": None, "foto_url": None, "tersedia": True, "bisa_dipesan": True,
            "harga_mulai": min(v["harga"] for v in varian), "varian": varian,
        })
    return {"status": "success", "data": {"kategori": list(groups.values()), "diperbarui": "2026-12-02T03:00:00Z"}}


def find_raw(payload: dict, nama: str) -> dict:
    return next(i for g in payload["data"]["kategori"] for i in g["items"] if i["nama"] == nama)


def remove_raw(payload: dict, nama: str) -> None:
    for group in payload["data"]["kategori"]:
        group["items"] = [i for i in group["items"] if i["nama"] != nama]


class FakeBackend:
    """Backend palsu yang bisa diubah di tengah tes, dengan jam palsu untuk cache."""

    def __init__(self, catalog: MenuCatalog):
        self.menu = backend_menu(catalog)
        self.pajak_persen = 10
        self.down = False
        self.requests: list[str] = []
        self.now = 1000.0

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request.url.path)
        if self.down:
            return httpx.Response(503, json={"status": "fail", "message": "mati"})
        if request.url.path == "/api/v1/public/menu":
            return httpx.Response(200, json=self.menu)
        if request.url.path == "/api/v1/public/info":
            return httpx.Response(200, json={"status": "success", "data": {"pajak_persen": self.pajak_persen}})
        return httpx.Response(404)

    def source(self, fallback: MenuCatalog, ttl: float = 30.0) -> MenuSource:
        client = httpx.Client(transport=httpx.MockTransport(self.handler))
        return MenuSource("http", fallback, base_url=BASE, ttl_seconds=ttl, http_client=client, clock=lambda: self.now)


@pytest.fixture
def backend(catalog):
    return FakeBackend(catalog)


# --------------------------------------------------------------------------- konversi
def test_backend_menu_keeps_csv_ids_and_curated_data(catalog):
    live = catalog_from_backend(backend_menu(catalog), catalog)
    assert [i.id for i in live.items] == [i.id for i in catalog.items]
    assert live.prices == catalog.prices
    bakakak, karedok = live.by_id["M03"], live.by_id["M23"]
    assert bakakak.variants == (("Sedang", 120000), ("Besar", 125000)) and bakakak.harga is None
    assert bakakak.price_text == catalog.by_id["M03"].price_text  # "Sedang Rp120.000 / Besar Rp125.000 per ekor"
    assert karedok.harga == 20000 and karedok.variants == () and karedok.varian == ""
    # Data kurasi menu.csv tetap dipakai untuk menu yang dikenal, bukan deskripsi/tag perkiraan dari database
    assert karedok.deskripsi == catalog.by_id["M23"].deskripsi and karedok.tags == catalog.by_id["M23"].tags
    assert live.by_id["M11"].sering_habis


def test_renamed_and_unknown_menus(catalog):
    payload = backend_menu(catalog)
    remembered: dict[int, str] = {}
    catalog_from_backend(payload, catalog, remembered)  # nama masih sama: id backend 23 -> M23 diingat
    find_raw(payload, "Karedok")["nama"] = "Karedok Spesial"
    find_raw(payload, "Cimplung").update(nama="Cimplung Keju", satuan="per 4 pcs")
    renamed = catalog_from_backend(payload, catalog, remembered)
    assert renamed.by_id["M23"].nama == "Karedok Spesial"  # diganti selama layanan berjalan: id dan kurasi tetap
    fresh = catalog_from_backend(payload, catalog)  # layanan baru dinyalakan setelah nama diganti
    unknown = next(i for i in fresh.items if i.nama == "Cimplung Keju")
    assert unknown.id.startswith("DB") and UNCONFIRMED_TAG in unknown.tags
    assert unknown.deskripsi == "Deskripsi dari database." and unknown.satuan == "4 pcs"
    assert unknown.price_text == "Rp15.000 per 4 pcs"


@pytest.mark.parametrize("payload", [{}, {"data": {"kategori": []}}, {"data": {"kategori": "bukan daftar"}}])
def test_invalid_backend_menu_is_rejected(catalog, payload):
    with pytest.raises(ValueError):
        catalog_from_backend(payload, catalog)


# --------------------------------------------------------------------------- cache & cadangan
def test_cache_and_change_detection(catalog, backend):
    source = backend.source(catalog)
    first = source.current()
    assert first.source == SOURCE_BACKEND and first.pajak_persen == 10
    assert backend.requests == ["/api/v1/public/menu", "/api/v1/public/info"]
    backend.now += 29
    assert source.current() is first and len(backend.requests) == 2  # masih dalam cache
    backend.now += 2
    assert source.current().catalog is first.catalog  # dibaca ulang, isinya sama: objek katalog yang sama
    find_raw(backend.menu, "Karedok")["varian"][0]["harga"] = 22000
    backend.now += 31
    changed = source.current().catalog
    assert changed is not first.catalog and changed.by_id["M23"].harga == 22000


def test_backend_down_uses_last_good_copy_then_csv(catalog, backend):
    backend.down = True
    cold = backend.source(catalog)
    assert cold.current().source == SOURCE_CSV and cold.current().catalog is catalog  # belum pernah terbaca

    backend.down = False
    find_raw(backend.menu, "Karedok")["varian"][0]["harga"] = 22000
    warm = backend.source(catalog)
    assert warm.current().source == SOURCE_BACKEND
    backend.down = True
    backend.now += 31
    snapshot = warm.current()
    assert snapshot.source == SOURCE_LAST_GOOD and snapshot.catalog.by_id["M23"].harga == 22000
    assert snapshot.pajak_persen == 10
    requests = len(backend.requests)
    warm.current()
    assert len(backend.requests) == requests  # backend mati tidak dicoba ulang di setiap pertanyaan


def test_csv_mode_never_calls_backend(catalog, backend):
    client = httpx.Client(transport=httpx.MockTransport(backend.handler))
    source = MenuSource("csv", catalog, base_url=BASE, http_client=client)
    assert source.current().catalog is catalog and source.current().source == SOURCE_CSV and backend.requests == []


def test_menu_source_mode_follows_live_status_mode(home):
    assert make_settings(home).menu_source_mode == "csv"
    assert make_settings(home, LIVE_STATUS_MODE="http").menu_source_mode == "http"
    assert make_settings(home, LIVE_STATUS_MODE="http", MENU_SOURCE_MODE="csv").menu_source_mode == "csv"


# --------------------------------------------------------------------------- KB dari menu terkini
def test_size_price_topic_is_generated_from_the_catalog(settings, catalog):
    info = {c.id: c for c in build_chunks(settings, catalog)}["info:harga-per-ukuran"].text
    assert "Bakakak Ayam Kampung: Sedang Rp120.000 / Besar Rp125.000 per ekor" in info
    assert "Nila Bakar: Sedang Rp50.000 / Besar Rp85.000 per ekor" in info
    payload = backend_menu(catalog)
    find_raw(payload, "Bakakak Ayam Kampung")["varian"][1]["harga"] = 130000
    live = catalog_from_backend(payload, catalog)
    assert "Besar Rp130.000" in {c.id: c for c in build_chunks(settings, live)}["info:harga-per-ukuran"].text


def test_tax_topic_states_the_backend_rate(settings, catalog):
    chunks = lambda rate: {c.id: c for c in build_chunks(settings, catalog, rate)}["info:pajak-dan-biaya-tambahan"].text  # noqa: E731
    assert "%" not in chunks(None)
    assert "Tarif pajak saat ini 10% dari total harga menu." in chunks(10)
    assert "tidak menambahkan pajak" in chunks(0) and "belum termasuk pajak" not in chunks(0)


def test_tax_percent_is_allowed_only_as_the_current_rate(catalog):
    assert gr.check_promo("Pajaknya 10% dari total harga menu.", {10}) == []
    assert gr.check_promo("Pajaknya 11% dari total harga menu.", {10}) == ["promo_karangan"]
    assert gr.check_promo("Pajaknya 10% dari total harga menu.") == ["promo_karangan"]  # tarif tidak diketahui
    assert gr.check_promo("Ada diskon 10% hari ini.", {10}) == ["promo_karangan"]
    assert gr.check_promo("Pajak 10% tapi ada diskon 10%.", {10}) == ["promo_karangan"]
    assert gr.check_promo("Karedok cuma 10% lebih mahal.", {10}) == ["promo_karangan"]  # bukan kalimat pajak


# --------------------------------------------------------------------------- asisten utuh
@pytest.fixture
def live_home(tmp_path):
    """Folder data sendiri: index Chroma tes ini tidak bercampur dengan index tes lain."""
    (tmp_path / "data").mkdir()
    for name in ("menu.csv", "menu_descriptions.csv", "restaurant_info.md"):
        shutil.copy(PROJECT_ROOT / "data" / name, tmp_path / "data" / name)
    shutil.copytree(PROJECT_ROOT / "data" / "fixtures", tmp_path / "data" / "fixtures")
    shutil.copytree(PROJECT_ROOT / "config", tmp_path / "config")
    return tmp_path


@pytest.fixture
def live_service(live_home, backend):
    def factory(*responses):
        cfg = make_settings(live_home)
        fallback = MenuCatalog.load(cfg.menu_path, cfg.menu_descriptions_path)
        mock = MockLLM(responses=list(responses))
        llm = LLMClient(mock, embedder=MockLLM())
        live = LiveStatusClient("mock", fixtures_dir=cfg.fixtures_dir, fixture_name="live_status.json")
        service = build_assistant(cfg, llm=llm, live_client=live, menu_source=backend.source(fallback))
        service.mock = mock
        return service
    return factory


def wait_for_index_sync():
    for thread in threading.enumerate():
        if thread.name == "kb-sync":
            thread.join(timeout=10)


def test_price_change_in_kelola_menu_reaches_the_assistant(live_service, backend):
    old = answer_json("Karedok harganya Rp20.000 per porsi.", ["menu.csv#M23"])
    new = answer_json("Karedok harganya Rp22.000 per porsi.", ["menu.csv#M23"])
    service = live_service(old, new, old, old)
    assert service.catalog.by_id["M23"].harga == 20000 and service.pajak_persen == 10

    find_raw(backend.menu, "Karedok")["varian"][0]["harga"] = 22000  # manager mengubah harga
    response, trace = service.chat_detailed("Berapa harga karedok?", "s1")
    assert service.catalog.by_id["M23"].harga == 20000 and not trace.violations  # masih dalam cache 30 detik
    backend.now += 31
    response, trace = service.chat_detailed("Berapa harga karedok?", "s2")
    assert "Rp22.000" in response.answer and not trace.violations  # dulu ditolak sebagai harga karangan
    assert "Rp22.000" in service.retriever.chunks["menu:M23"].text
    assert service.toolbox.catalog is service.catalog is service.intent_router.rules.catalog
    response, trace = service.chat_detailed("Berapa harga karedok?", "s3")  # LLM menyebut harga lama
    assert "harga_salah:Karedok=Rp20.000" in trace.violations
    assert "Rp20.000" not in response.answer and "Rp22.000" in response.answer

    wait_for_index_sync()
    stored = service.retriever.index._collection.get(ids=["menu:M23"], include=["documents"])
    assert "Rp22.000" in stored["documents"][0]  # index vektor ikut disinkronkan di belakang


def test_deactivated_menu_is_no_longer_offered(live_service, backend):
    service = live_service()
    assert service.catalog.find("cimplung")
    remove_raw(backend.menu, "Cimplung")  # manager menonaktifkan menu: hilang dari GET /public/menu
    backend.now += 31
    service.chat("Ada cimplung?", "s1")
    assert service.catalog.find("cimplung") == [] and "menu:M22" not in service.retriever.chunks
    assert "Cimplung" not in service.retriever.chunks["menulist:makanan"].text


def test_assistant_may_state_the_current_tax_rate(live_service, backend):
    service = live_service(answer_json("Harga menu belum termasuk pajak. Pajaknya 10% dari total harga menu.",
                                       ["restaurant_info.md#pajak-dan-biaya-tambahan"]))
    response, trace = service.chat_detailed("Harganya sudah termasuk pajak?", "s1")
    assert "10%" in response.answer and not trace.violations
    assert "Tarif pajak saat ini 10%" in service.retriever.chunks["info:pajak-dan-biaya-tambahan"].text


def test_health_reports_the_menu_source(live_service, backend):
    service = live_service()
    health = _health(service.settings, service)
    assert health.menu == {"mode": "http", "sumber": "backend", "jumlah_menu": 53, "pajak_persen": 10}
    backend.down = True
    backend.now += 31
    assert _health(service.settings, service).menu["sumber"] == SOURCE_LAST_GOOD


def test_backend_down_at_start_uses_csv_and_recovers(live_service, backend):
    backend.down = True
    service = live_service()
    assert service.menu_source.current().source == SOURCE_CSV and service.pajak_persen is None
    backend.down = False
    find_raw(backend.menu, "Karedok")["varian"][0]["harga"] = 22000
    backend.now += 31
    service.chat("Berapa harga karedok?", "s1")
    assert service.catalog.by_id["M23"].harga == 22000 and service.pajak_persen == 10
