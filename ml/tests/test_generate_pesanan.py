"""Tes generator data pesanan sintetis (Tugas 1, 1b, 2, 3, 4, 5)."""

from __future__ import annotations

import random
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parent
sys.path.insert(0, str(ROOT / "scripts"))

from generate_pesanan import (  # noqa: E402
    KATEGORI,
    baca_jam_sibuk,
    baca_kunjungan,
    baca_libur_nasional,
    baca_menu,
    hitung_frekuensi,
    hitung_porsi_bakakak,
    hitung_porsi_nila,
    isi_pesanan,
    jalankan_generate,
    kelas_yang_muat,
    rencana_waktu,
)

FIXTURE_DIR = Path(__file__).resolve().parent / "fixtures" / "pesanan_kecil"
FOLDER_RAYHAN = REPO / "ml" / "data" / "sintetis"
PATH_MENU = REPO / "ml" / "assistant" / "data" / "menu.csv"
PATH_LIBUR = REPO / "shared" / "data" / "libur-nasional.json"
T0 = datetime(2026, 8, 1, 12, 0, tzinfo=timezone(timedelta(hours=7)))


@pytest.fixture(scope="module")
def hasil_fixture(tmp_path_factory):
    """Satu kali generate pada fixture 3 kunjungan, dipakai banyak tes."""
    keluaran = tmp_path_factory.mktemp("pesanan_fixture")
    return jalankan_generate(FIXTURE_DIR, seed=42, keluaran=keluaran)


# ---------------------------------------------------------------------------
# Tugas 1: pembacaan data
# ---------------------------------------------------------------------------


def test_baca_kunjungan_menggabungkan_tiga_berkas():
    k = baca_kunjungan(FIXTURE_DIR)
    assert len(k) == 3
    assert {"visit_id", "jam_duduk", "jam_pulang", "jumlah_orang", "meja", "jam_sibuk"} <= set(k[0])


def test_baca_kunjungan_melewati_no_show():
    k = baca_kunjungan(FIXTURE_DIR)
    assert {x["visit_id"] for x in k} == {"V000001", "V000002", "V000003"}


def test_baca_kunjungan_mengambil_meja_dan_antre():
    k = {x["visit_id"]: x for x in baca_kunjungan(FIXTURE_DIR)}
    assert k["V000001"]["meja"] == "S05"
    assert k["V000001"]["jumlah_orang"] == 5
    assert k["V000001"]["antre_menit"] == 5.0
    assert k["V000002"]["antre_menit"] == 0.0  # tidak ada baris antre, default nol


def test_baca_kunjungan_menandai_jam_sibuk_dari_hourly_summary():
    sibuk = baca_jam_sibuk(FIXTURE_DIR / "hourly_summary.csv")
    assert sibuk["2026-08-01"] == {11, 12, 13, 14, 15}
    k = {x["visit_id"]: x for x in baca_kunjungan(FIXTURE_DIR)}
    assert k["V000001"]["jam_sibuk"] is True  # duduk 13:32
    assert k["V000002"]["jam_sibuk"] is False  # duduk 17:22


def test_baca_menu_53_baris():
    menu = baca_menu(PATH_MENU)
    assert len(menu) == 53
    assert next(m for m in menu if m["nama"] == "Bakakak Ayam Kampung")["satuan"] == "ekor"


def test_baca_menu_varian_dan_harga():
    menu = {m["nama"]: m for m in baca_menu(PATH_MENU)}
    assert menu["Bakakak Ayam Kampung"]["varian"] == [("Sedang", 120000), ("Besar", 125000)]
    assert menu["Nila Bakar"]["varian"] == [("Sedang", 50000), ("Besar", 85000)]
    assert menu["Lemon Tea"]["varian"] == [("Es", 15000), ("Panas", 15000)]
    assert menu["Nasi"]["varian"] == [("Reguler", 7000)]
    assert len([m for m in menu.values() if m["varian"] == [("Reguler", menu[m["nama"]]["varian"][0][1])]]) == 48


# ---------------------------------------------------------------------------
# Tugas 1b: tanggal merah dibaca, tidak disalin
# ---------------------------------------------------------------------------


def test_baca_libur_nasional_dari_repo():
    libur = baca_libur_nasional(PATH_LIBUR)
    assert libur["2026-08-17"] == "Hari Kemerdekaan Republik Indonesia"
    assert libur["2026-08-25"] == "Maulid Nabi Muhammad SAW"


def test_berkas_libur_tidak_ada_melempar_pesan_jelas():
    with pytest.raises(RuntimeError, match="libur"):
        baca_libur_nasional(Path("berkas/tidak/ada.json"))


def test_tanggal_merah_rayhan_tertandai():
    k = baca_kunjungan(FOLDER_RAYHAN)
    assert len(k) == 12524
    assert {x["tanggal"] for x in k if x["tanggal_merah"]} == {"2026-08-17", "2026-08-25"}
    assert {x["nama_libur"] for x in k if x["tanggal_merah"]} == {
        "Hari Kemerdekaan Republik Indonesia",
        "Maulid Nabi Muhammad SAW",
    }


# ---------------------------------------------------------------------------
# Tugas 2: waktu saji dari komponen PIC
# ---------------------------------------------------------------------------


def test_saji_masuk_rentang_pic():
    for duduk in (30, 45, 60):
        for sibuk in (False, True):
            w = rencana_waktu(T0, T0 + timedelta(minutes=duduk), sibuk, random.Random(1))
            saji = (w["jam_saji"] - w["jam_pesan"]).total_seconds() / 60
            assert 16 <= saji <= 35


def test_saji_tidak_pernah_setelah_pulang():
    for duduk in (30, 45, 60):
        for sibuk in (False, True):
            for seed in range(20):
                pulang = T0 + timedelta(minutes=duduk)
                w = rencana_waktu(T0, pulang, sibuk, random.Random(seed))
                assert w["jam_saji"] <= pulang
                assert w["sisa_makan_menit"] >= 0


def test_masak_mengikuti_pic_q33():
    for seed in range(10):
        sepi = rencana_waktu(T0, T0 + timedelta(minutes=60), False, random.Random(seed))
        sibuk = rencana_waktu(T0, T0 + timedelta(minutes=60), True, random.Random(seed))
        assert sepi["masak_menit"] == 10  # PIC Q33 sepi
        assert 10 <= sibuk["masak_menit"] <= 20  # PIC Q33 sibuk


# ---------------------------------------------------------------------------
# Tugas 3: kelas menu menurut sisa waktu
# ---------------------------------------------------------------------------


def test_kelas_menurun_saat_waktu_sempit():
    # MASAK_KELAS {"cepat": 10, "normal": 15, "lama": 20}, semuanya di dalam
    # rentang PIC Q33 (10-20 menit). Kelas cepat tidak boleh di bawah 10 menit,
    # kalau tidak aturan 8 kamus dilanggar.
    assert kelas_yang_muat(25) == {"lama", "normal", "cepat"}
    assert kelas_yang_muat(17) == {"normal", "cepat"}
    assert kelas_yang_muat(12) == {"cepat"}
    assert kelas_yang_muat(3) == {"cepat"}  # KELAS_CADANGAN


def test_kelas_selalu_ada_yang_muat():
    for sisa in (-5, 0, 1, 4, 5, 9, 10, 19, 20, 100):
        assert kelas_yang_muat(sisa)


# ---------------------------------------------------------------------------
# Tugas 4: komposisi pesanan dan porsi
# ---------------------------------------------------------------------------


def test_porsi_bakakak_empat_orang():
    assert hitung_porsi_bakakak(4) == 2  # ceil(4/3.5)


def test_porsi_mengikuti_pic_q32():
    for orang, ekor in ((1, 1), (2, 1), (3, 1), (4, 2), (5, 2), (6, 2)):
        assert hitung_porsi_bakakak(orang) == ekor
    for orang, ekor in ((1, 1), (2, 1), (3, 2), (4, 2), (5, 2), (6, 3)):
        assert hitung_porsi_nila(orang) == ekor


def test_bakakak_peringkat_satu(hasil_fixture):
    freq = hitung_frekuensi(hasil_fixture["order_items"])
    lauk = [n for n in freq if KATEGORI[n] == "makanan" and n != "Nasi"]
    assert lauk[0] == "Bakakak Ayam Kampung"


def test_setiap_item_punya_kode_menu(hasil_fixture):
    # Plan menulis r"M\\d{2}", tetapi menu.csv memakai lima awalan: M (makanan),
    # S (sambel), C (cemilan), G (gorengan), D (minuman). Lihat bagian masalah.
    for i in hasil_fixture["order_items"]:
        assert re.fullmatch(r"[A-Z]\d{2}", i["kode_menu"])


def test_setiap_kode_menu_ada_di_menu_csv(hasil_fixture):
    kode = {m["kode"] for m in baca_menu(PATH_MENU)}
    for i in hasil_fixture["order_items"]:
        assert i["kode_menu"] in kode


def test_setiap_item_harganya_cocok_menu(hasil_fixture):
    harga = {}
    for m in baca_menu(PATH_MENU):
        for nama_varian, nilai in m["varian"]:
            harga[(m["kode"], nama_varian)] = nilai
    for i in hasil_fixture["order_items"]:
        assert i["harga_satuan"] == harga[(i["kode_menu"], i["nama_varian"])]


def test_pesanan_pertama_punya_makanan(hasil_fixture):
    per_order: dict[str, list[dict]] = {}
    for i in hasil_fixture["order_items"]:
        per_order.setdefault(i["order_id"], []).append(i)
    pertama = {}
    for o in hasil_fixture["orders"]:
        pertama.setdefault(o["visit_id"], o["order_id"])
    for order_id in pertama.values():
        assert any(
            i["kategori"] == "makanan" and i["dibatalkan"] == "false"
            for i in per_order[order_id]
        )


def test_isi_pesanan_menghormati_kelas():
    menu = baca_menu(PATH_MENU)
    for seed in range(20):
        isi = isi_pesanan(random.Random(seed), menu, 4, {"cepat"})
        assert isi
        for item in isi.values():
            assert item["kelas"] == "cepat"


def test_varian_hanya_yang_sah():
    sah = {"Reguler", "Sedang", "Besar", "Es", "Panas"}
    menu = baca_menu(PATH_MENU)
    for seed in range(30):
        for item in isi_pesanan(random.Random(seed), menu, 5, set(__import__("generate_pesanan").MASAK_KELAS)).values():
            assert item["nama_varian"] in sah


# ---------------------------------------------------------------------------
# Tugas 5: tagihan, pembayaran, pembatalan
# ---------------------------------------------------------------------------


def test_pembayaran_tidak_melebihi_jam_pulang(hasil_fixture):
    k = {x["visit_id"]: x for x in baca_kunjungan(FIXTURE_DIR)}
    jam_pulang = {b["bill_id"]: k[b["visit_id"]]["jam_pulang"] for b in hasil_fixture["bills"]}
    for p in hasil_fixture["payments"]:
        if p["waktu_bayar"]:
            assert p["waktu_bayar"] <= jam_pulang[p["bill_id"]]


def test_item_batal_hanya_sebelum_masuk_dapur(hasil_fixture):
    for i in hasil_fixture["order_items"]:
        if i["dibatalkan"] == "true":
            assert i["waktu_batal"] <= i["waktu_masuk_dapur"]


def test_satu_kunjungan_satu_tagihan(hasil_fixture):
    kunjungan = {x["visit_id"] for x in baca_kunjungan(FIXTURE_DIR)}
    tagihan = [b["visit_id"] for b in hasil_fixture["bills"]]
    assert sorted(tagihan) == sorted(kunjungan)
    assert len(tagihan) == len(set(tagihan))


def test_total_tagihan_sama_dengan_item_sah(hasil_fixture):
    for b in hasil_fixture["bills"]:
        item_sah = [
            i
            for i in hasil_fixture["order_items"]
            if i["dibatalkan"] == "false"
            and i["order_id"] in {o["order_id"] for o in hasil_fixture["orders"] if o["visit_id"] == b["visit_id"]}
        ]
        assert b["total"] == sum(i["harga_satuan"] * i["jumlah"] for i in item_sah)
        assert b["total"] > 0


def test_jumlah_bagian_pembayaran_sama_dengan_tagihan(hasil_fixture):
    for b in hasil_fixture["bills"]:
        aktif = [
            p
            for p in hasil_fixture["payments"]
            if p["bill_id"] == b["bill_id"] and p["status"] == "berhasil"
        ]
        assert len(aktif) == b["jumlah_bagian"]
        assert sum(p["jumlah"] for p in aktif) == b["total"]
        assert b["status"] == "lunas"
        assert b["waktu_lunas"] == max(p["waktu_bayar"] for p in aktif)


def test_bagian_ke_unik_per_tagihan(hasil_fixture):
    per_bill: dict[str, list[int]] = {}
    for p in hasil_fixture["payments"]:
        if p["status"] != "dibatalkan":
            per_bill.setdefault(p["bill_id"], []).append(p["bagian_ke"])
    for bagian in per_bill.values():
        assert len(bagian) == len(set(bagian))


def test_pembayaran_simulasi_selalu_true(hasil_fixture):
    for p in hasil_fixture["payments"]:
        assert p["simulasi"] == "true"
        assert p["metode"] in {"qris_simulasi", "tunai_kasir"}
        if p["metode"] == "tunai_kasir":
            assert p["lokasi"] == "kasir"


def test_status_pesanan_sah(hasil_fixture):
    for o in hasil_fixture["orders"]:
        assert o["sumber"] in {"qr_meja", "waiters"}
        assert o["status"] in {"diterima", "dimasak", "siap_saji", "disajikan", "dibatalkan"}


# ---------------------------------------------------------------------------
# Keluaran CSV dan ringkasan
# ---------------------------------------------------------------------------


def test_menulis_csv_dan_ringkasan(hasil_fixture, tmp_path_factory):
    import csv
    import json

    keluaran = tmp_path_factory.mktemp("pesanan_tulis")
    jalankan_generate(FIXTURE_DIR, seed=42, keluaran=keluaran)
    for nama in ("orders.csv", "order_items.csv", "bills.csv", "payments.csv", "ringkasan_pesanan.json"):
        assert (keluaran / nama).exists(), nama

    with (keluaran / "orders.csv").open(encoding="utf-8", newline="") as berkas:
        baris = list(csv.DictReader(berkas))
    assert baris
    assert set(baris[0]) == {
        "order_id", "visit_id", "sumber", "status", "catatan", "waktu_pesan",
        "waktu_masuk_dapur", "waktu_dimasak", "waktu_siap", "waktu_disajikan",
        "waktu_batal", "alasan_batal",
    }
    assert all(b["waktu_pesan"].endswith("+0700") for b in baris)

    ringkasan = json.loads((keluaran / "ringkasan_pesanan.json").read_text(encoding="utf-8"))
    assert ringkasan["jumlah_kunjungan"] == 3
    assert ringkasan["seed"] == 42
    assert set(ringkasan) == {
        "seed", "jumlah_kunjungan", "jumlah_pesanan", "jumlah_item",
        "rata_saji_menit", "rata_makan_menit", "lima_teratas", "tanggal_merah",
        "total_belanja", "rata_lama_duduk_data", "rata_lama_duduk_lama",
    }
    assert ringkasan["rata_lama_duduk_lama"] == 59.95


def test_hasil_fixture_menutup_semua_kunjungan(hasil_fixture):
    kunjungan = {x["visit_id"] for x in baca_kunjungan(FIXTURE_DIR)}
    assert {o["visit_id"] for o in hasil_fixture["orders"]} == kunjungan


# ---------------------------------------------------------------------------
# Data asli
# ---------------------------------------------------------------------------


@pytest.fixture(scope="module")
def hasil_asli(tmp_path_factory):
    keluaran = tmp_path_factory.mktemp("pesanan_rayhan")
    return jalankan_generate(FOLDER_RAYHAN, seed=2026, keluaran=keluaran)


def test_data_asli_menghasilkan_pesanan_untuk_semua_kunjungan(hasil_asli):
    kunjungan = baca_kunjungan(FOLDER_RAYHAN)
    assert len(kunjungan) == 12524
    assert len(hasil_asli["orders"]) >= len(kunjungan)
    assert {k["visit_id"] for k in kunjungan} <= {o["visit_id"] for o in hasil_asli["orders"]}
    assert len(hasil_asli["bills"]) == len(kunjungan)


def test_data_asli_bakakak_peringkat_satu(hasil_asli):
    # Peringkat dihitung di antara makanan, Nasi dikecualikan.
    freq = hitung_frekuensi(hasil_asli["order_items"])
    lauk = [n for n in freq if KATEGORI[n] == "makanan" and n != "Nasi"]
    assert lauk[0] == "Bakakak Ayam Kampung"


def test_data_asli_lima_menu_pic_menempati_lima_teratas(hasil_asli):
    freq = hitung_frekuensi(hasil_asli["order_items"])
    lauk = [n for n in freq if KATEGORI[n] == "makanan" and n != "Nasi"]
    assert lauk[:5] == [
        "Bakakak Ayam Kampung",
        "Nila Bakar",
        "Nila Cobek",
        "Cobek Belut",
        "Karedok",
    ] or set(lauk[:5]) == {
        "Bakakak Ayam Kampung",
        "Nila Bakar",
        "Nila Cobek",
        "Cobek Belut",
        "Karedok",
    }


def test_data_asli_waktu_saji_dan_makan_wajar(hasil_asli):
    r = hasil_asli["ringkasan"]
    assert 16 <= r["rata_saji_menit"] <= 35
    assert 10 <= r["rata_makan_menit"] <= 44
    assert r["rata_lama_duduk_data"] == pytest.approx(44.97, abs=0.01)
    assert r["tanggal_merah"] == ["2026-08-17", "2026-08-25"]


def test_data_asli_tidak_ada_yang_disajikan_setelah_pulang(hasil_asli):
    # Invarian keras: total waktu dari duduk sampai saji tidak boleh melewati jam pulang
    # pada kunjungan mana pun, termasuk lewat jalur pesanan susulan.
    pulang = {k["visit_id"]: k["jam_pulang"] for k in baca_kunjungan(FOLDER_RAYHAN)}
    terlambat = [
        o["order_id"] for o in hasil_asli["orders"] if o["waktu_disajikan"] and o["waktu_disajikan"] > pulang[o["visit_id"]]
    ]
    assert terlambat == []


def test_data_asli_setiap_kunjungan_punya_waktu_makan_cukup(hasil_asli):
    pulang = {k["visit_id"]: k["jam_pulang"] for k in baca_kunjungan(FOLDER_RAYHAN)}
    saji_terakhir: dict[str, datetime] = {}
    for o in hasil_asli["orders"]:
        if not o["waktu_disajikan"]:
            continue
        lama = saji_terakhir.get(o["visit_id"])
        if lama is None or o["waktu_disajikan"] > lama:
            saji_terakhir[o["visit_id"]] = o["waktu_disajikan"]
    kurang = [
        visit_id
        for visit_id, waktu in saji_terakhir.items()
        if (pulang[visit_id] - waktu).total_seconds() / 60 < 10
    ]
    assert kurang == []


def test_data_asli_total_belanja_wajar(hasil_asli):
    # Ukuran grup pada data kunjungan berhenti di 6 orang, jadi total belanja
    # memusat di sekitar Rp435.000 (bakakak 2 ekor dan nila 3 ekor). Pesanan
    # susulan menambah sebagian, sehingga ekor sebaran menyentuh Rp1 juta pada
    # satu tagihan.
    r = hasil_asli["ringkasan"]["total_belanja"]
    assert 300000 <= r["median"] <= 450000
    assert 600000 <= r["maks"] <= 1200000
    assert r["di_atas_1_juta"] <= len(hasil_asli["bills"]) // 1000
