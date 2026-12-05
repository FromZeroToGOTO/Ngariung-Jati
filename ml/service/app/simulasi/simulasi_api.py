"""Simulasi "bagaimana jika" untuk /ai/simulate: antrean kejadian (discrete event).

Kenapa kejadian, bukan rumus
----------------------------
Rumus deterministik yang lama hanya memakai jumlah meja, sehingga meja tambahan
berkapasitas 4 dan berkapasitas 6 menghasilkan angka yang sama. Padahal 31,8% grup
yang duduk berukuran 5 orang atau lebih, dan meja kapasitas 4 tidak bisa menampung mereka.
Simulasi kejadian memilih meja satu per satu, jadi perbedaan kapasitas ikut terhitung.

Batas yang dijaga
-----------------
- Kalibrasi dibaca dari JSON (profil jam, ukuran grup, sebaran lama duduk).
  Saat melayani tidak ada kunjungan.csv, pandas, maupun numpy.
- Hasil deterministik per (tanggal, kondisi, skenario). Permintaan yang sama
  menghasilkan angka yang sama, syarat utama agar angka bisa dipertanggungjawabkan.
- tanggal menentukan profil hari. Jumat sampai Minggu memakai profil akhir pekan,
  sisanya hari biasa, ditambah daftar tanggal merah dari kalibrasi.

Angka yang dilaporkan adalah keluaran simulasi, bukan janji. Akurasi terhadap
kenyataan ada di hasil_akurasi.json.
"""

from __future__ import annotations

import hashlib
import json
import random
from pathlib import Path

#: Versi model. Dilaporkan di respons supaya pembaca tahu angka ini dari mesin mana.
VERSI = "antrean-kejadian-v1"

_KAL = Path(__file__).resolve().parents[2] / "data" / "simulasi" / "kalibrasi_simulasi.json"

#: Penanda awal menit jam buka. Kedatangan dibangkitkan dalam menit sejak 00:00 hari itu.
JAM_BUKA, JAM_TUTUP = 9, 18

#: Kapasitas meja yang ditambahkan lewat skenario. Kontrak /ai/simulate hanya punya
#: `tambah_meja`, tanpa kapasitas, jadi dipakai meja standar restoran ini.
KAPASITAS_MEJA_TAMBAHAN = 4


def muat_kalibrasi(berkas: Path | str | None = None) -> dict:
    """Baca kalibrasi_simulasi.json. Gagal dengan pesan jelas, tidak diam-diam.

    Raises:
        FileNotFoundError: berkas tidak ada (kesalahan pemasangan).
        ValueError: berkas ada tetapi bukan JSON yang bisa dipakai.
    """
    f = Path(berkas) if berkas else _KAL
    if not f.is_file():
        raise FileNotFoundError(f"kalibrasi simulasi tidak ada: {f}")
    data = json.loads(f.read_text(encoding="utf-8"))
    for kunci in ("meja", "jenis_hari"):
        if kunci not in data:
            raise ValueError(f"kalibrasi simulasi tidak punya kunci {kunci!r}: {f}")
    return data


def jenis_hari(tanggal, kal: dict) -> str:
    """'akhir_pekan' untuk Sabtu-Minggu dan tanggal merah, 'hari_biasa' untuk selain itu.

    Batas Sabtu-Minggu, bukan Jumat, karena itulah yang dipakai data kalibrasi
    (generator: `tgl.weekday() >= 5`).

    Tanggal merah nasional ikut dihitung sebagai akhir pekan. Dasarnya keputusan operasional,
    bukan temuan data: fitur "bagaimana jika" dipakai untuk mengira-ngira hari libur juga, dan
    pada hari libur rumah makan cenderung dipenuhi keluarga yang datang berombongan seperti
    akhir pekan. Dataset sintetis tidak bisa menguatkan atau membantah ini karena generatornya
    menulis `holiday_uplift: {"status": "unknown", "used_in_simulation": false}` — keramaian
    libur tidak pernah dimodelkan. Karena itu hari libur juga dikeluarkan dari hitungan profil
    di `ml/scripts/kalibrasi_simulasi.py`; keduanya harus berubah bersamaan.
    """
    if isinstance(tanggal, str):
        from datetime import date

        tanggal = date.fromisoformat(tanggal)
    if tanggal.isoformat() in set(kal.get("tanggal_merah", [])):
        return "akhir_pekan"
    return "akhir_pekan" if tanggal.weekday() >= 5 else "hari_biasa"


def susun_meja(jumlah: int, kapasitas_total: int, kal: dict) -> list[int]:
    """Daftar kapasitas tiap meja dari jumlah dan total kursi yang dikirim backend.

    Sebaran mengikuti kalibrasi: sekitar 22% meja berkapasitas besar (6), sisanya kecil (4),
    dengan perbandingan 1,5. Ukuran dasarnya dihitung dari total kursi backend, lalu sisa
    kursi dibagikan satu per satu supaya jumlahnya tetap sama dengan yang dilaporkan backend.
    """
    n = max(int(jumlah), 1)
    kecil_p = int(kal["meja"].get("kapasitas_kecil", 4))
    besar_p = int(kal["meja"].get("kapasitas_besar", 6))
    rasio = besar_p / kecil_p
    n_besar = min(int(round(float(kal["meja"].get("porsi_besar", 0.22)) * n)), n)
    n_kecil = n - n_besar

    dasar = max(1, int(round(kapasitas_total / (n_kecil + rasio * n_besar))))
    meja = [dasar] * n_kecil + [max(dasar + 1, int(round(dasar * rasio)))] * n_besar

    # Sisa kursi dibagikan ke meja terbesar dulu, lalu bergilir, sampai jumlahnya persis.
    sisa = int(kapasitas_total) - sum(meja)
    urut = sorted(range(n), key=lambda i: meja[i], reverse=True)
    i = 0
    while sisa != 0 and i < 20 * n:
        j = urut[i % n]
        langkah = 1 if sisa > 0 else -1
        if meja[j] + langkah >= 1:
            meja[j] += langkah
            sisa -= langkah
        i += 1
    return meja


def _benih(tanggal, naik_persen: float, ulangan: int = 0) -> int:
    """Benih tetap dari tanggal, kenaikan pengunjung, dan nomor ulangan. Bukan hash()
    bawaan, yang berubah tiap proses.

    Meja SENGAJA tidak ikut jadi benih: skenario "tambah meja" harus memakai kedatangan yang
    identik dengan kondisi sekarang, kalau tidak perbedaan hasil bisa berasal dari undian yang
    berbeda, bukan dari meja tambahannya. Ditemukan lewat uji urutan: +3 meja sempat menaikkan
    tunggu karena populasinya diundi ulang.
    """
    teks = f"{tanggal}|{naik_persen}|{ulangan}"
    return int.from_bytes(hashlib.blake2b(teks.encode(), digest_size=8).digest(), "big")


def bangkitkan_hari(kal: dict, tanggal, naik_persen: float,
                    lama_rata: float, orang_rata: float, ulangan: int = 0) -> dict:
    """Bangkitkan kedatangan satu hari dari profil kalibrasi.

    Kedatangan hanya bergantung pada tanggal, kenaikan pengunjung, dan nomor ulangan. Susunan
    meja tidak mempengaruhi siapa yang datang; itu yang membuat perbandingan sebelum/sesudah
    adil.

    `lama_rata` dan `orang_rata` adalah angka nyata dari backend (4 minggu terakhir).
    Kalau keduanya berbeda dari rata-rata kalibrasi, sebaran diskalakan dengan
    perbandingannya, supaya kondisi yang dikirim backend benar-benar dipakai.
    """
    jenis = jenis_hari(tanggal, kal)
    p = kal["jenis_hari"][jenis]
    rng = random.Random(_benih(tanggal, naik_persen, ulangan))

    n = max(1, round(p["grup_per_hari"] * (1 + naik_persen / 100)))
    jam = {int(h): v for h, v in p["profil_jam"].items() if JAM_BUKA <= int(h) < JAM_TUTUP}
    jam_list = sorted(jam)
    bobot = [jam[h] for h in jam_list]

    skala_lama = lama_rata / p["rata_lama"] if p.get("rata_lama") else 1.0
    skala_orang = orang_rata / p["rata_orang"] if p.get("rata_orang") else 1.0
    ukuran = {int(s): v for s, v in p["ukuran_grup"].items()}
    uk_s, uk_bobot = sorted(ukuran), [ukuran[s] for s in sorted(ukuran)]
    q = p["lama_duduk_kuantil"]
    lo, hi = q[0], q[-1]

    baris = []
    for _ in range(n):
        h = rng.choices(jam_list, weights=bobot)[0]
        tiba = h * 60 + rng.uniform(0, 60)
        lama = rng.uniform(lo, hi) * skala_lama
        orang = max(1, round(rng.choices(uk_s, weights=uk_bobot)[0] * skala_orang))
        baris.append((tiba, max(1.0, min(300.0, lama)), orang))
    baris.sort()
    return {"ked": [b[0] for b in baris], "lama": [b[1] for b in baris],
            "orang": [b[2] for b in baris], "jenis_hari": jenis}


def _jalankan(ked: list[float], lama: list[float], orang: list[int],
              kapasitas: list[int], jeda: float = 0.0) -> dict:
    """Satu hari: tiap grup mengambil meja paling awal bebas yang muat, atau menunggu.

    `jeda` adalah menit meja masih terpakai setelah grup pergi (dibersihkan, disiapkan).
    Nilainya dipilih saat kalibrasi dari data latih, bukan ditetapkan di sini.
    """
    if not kapasitas:
        raise ValueError("tidak ada meja; skenario tidak sah")
    bebas = [0.0] * len(kapasitas)
    tunggu: list[float] = []
    menunggu = 0
    antre_terpanjang = 0
    for i, tiba in enumerate(ked):
        calon = [j for j, kap in enumerate(kapasitas) if kap >= orang[i]]
        if not calon:
            # Grup lebih besar dari meja mana pun. Tetap dilayani meja terbesar supaya
            # jumlah grup tidak hilang dari hitungan; tidak realistis, tetapi tercatat.
            calon = [max(range(len(kapasitas)), key=lambda j: kapasitas[j])]
        j = min(calon, key=lambda j: bebas[j])
        mulai = max(tiba, bebas[j])
        tunggu.append(mulai - tiba)
        bebas[j] = mulai + lama[i] + jeda
        menunggu += (mulai - tiba) > 0.5
        antre_terpanjang = max(antre_terpanjang, menunggu)

    antre = [t for t in tunggu if t > 0.5]
    return {
        "rata": sum(tunggu) / len(tunggu),
        "rata_antre": sum(antre) / len(antre) if antre else 0.0,
        "maks": max(tunggu),
        "antre_terpanjang": antre_terpanjang,
        "n_grup": len(tunggu),
        "n_menunggu": len(antre),
    }


def jalankan_hari(kal: dict, tanggal, meja: list[int], lama_rata: float,
                  orang_rata: float, naik_persen: float = 0.0,
                  ulangan: int | None = None) -> dict:
    """Jalankan satu hari beberapa kali lalu ratakan.

    Satu undian menghasilkan angka yang bisa bergeser hanya karena kebetulan undian.
    Merata-ratakan `ulangan` hari dengan benih berbeda membuat jawaban lebih stabil, dan
    itulah yang dilaporkan. Jumlah ulangan dipilih saat kalibrasi dari data latih.
    """
    n = int(ulangan if ulangan is not None else kal.get("ulangan", 1))
    n = max(1, n)
    jeda = float(kal.get("jeda_bersih_meja_menit", 0.0))

    hasil = []
    for r in range(n):
        h = bangkitkan_hari(kal, tanggal, naik_persen, lama_rata, orang_rata, ulangan=r)
        hasil.append(_jalankan(h["ked"], h["lama"], h["orang"], meja, jeda))

    return {
        "rata": sum(x["rata"] for x in hasil) / n,
        "rata_antre": sum(x["rata_antre"] for x in hasil) / n,
        "maks": max(x["maks"] for x in hasil),
        "antre_terpanjang": round(sum(x["antre_terpanjang"] for x in hasil) / n),
        "n_grup": hasil[0]["n_grup"],
        "n_menunggu": sum(x["n_menunggu"] for x in hasil) / n,
        "jenis_hari": hasil[0].get("jenis_hari", jenis_hari(tanggal, kal)),
    }


def simulasi(body: dict, kal: dict | None = None) -> dict:
    """Jawaban /ai/simulate dari kondisi nyata yang dikirim backend.

    Args:
        body: SimulateRequest sebagai dict. Hanya field yang dipakai dibaca, supaya
            fungsi ini tidak bergantung pada objek pydantic.
        kal: kalibrasi yang sudah dimuat; dibaca dari berkas bila None.

    Returns:
        dict dengan kunci sebelum, sesudah, kesimpulan, model_versi.
    """
    kal = kal or muat_kalibrasi()
    k = body["kondisi_sekarang"]
    s = body["skenario"]
    tanggal = body["tanggal"]
    tambah = int(s.get("tambah_meja", 0))
    naik = float(s.get("kenaikan_pengunjung_persen", 0.0))
    lama_rata = float(k["rata_rata_lama_duduk_menit"])
    orang_rata = float(k["rata_rata_orang_per_grup"])
    jumlah = int(k["jumlah_meja"])

    meja_awal = susun_meja(jumlah, int(k["kapasitas_total"]), kal)
    # Skenario bisa menghabiskan meja. Kontrak menolaknya, tetapi fungsi ini tetap aman.
    meja_akhir = meja_awal + [KAPASITAS_MEJA_TAMBAHAN] * max(tambah, 0)
    if tambah < 0:
        meja_akhir = meja_akhir[:max(1, len(meja_akhir) + tambah)]

    sebelum = jalankan_hari(kal, tanggal, meja_awal, lama_rata, orang_rata, 0.0)
    sesudah = jalankan_hari(kal, tanggal, meja_akhir, lama_rata, orang_rata, naik)

    a, b = round(sebelum["rata"]), round(sesudah["rata"])
    if b < a:
        perubahan = f"memangkas rata-rata tunggu {a - b} menit"
    elif b > a:
        perubahan = f"menambah rata-rata tunggu {b - a} menit"
    else:
        perubahan = "tidak mengubah rata-rata tunggu"

    # Satu kalimat sebab, dihitung bukan dikarang: kalau meja tambahan berkapasitas 4
    # nyaris tidak menolong padahal ada grup besar, sebutkan pembanding kapasitas 6.
    catatan = ""
    if tambah > 0:
        pembanding = jalankan_hari(kal, tanggal, meja_awal + [6] * tambah,
                                   lama_rata, orang_rata, naik)
        beda = round(pembanding["rata"])
        if beda < b:
            catatan = (f" Meja berkapasitas 6 untuk skenario sama: {beda} menit, "
                       f"karena sebagian grup butuh meja besar.")

    kesimpulan = (f"Skenario ini {perubahan}, dari {a} menjadi {b} menit, dengan antrean "
                  f"terpanjang {sebelum['antre_terpanjang']} menjadi "
                  f"{sesudah['antre_terpanjang']} grup.{catatan}")[:300]

    return {
        "sebelum": {"rata_rata_tunggu_menit": a,
                    "antrean_terpanjang": int(sebelum["antre_terpanjang"])},
        "sesudah": {"rata_rata_tunggu_menit": b,
                    "antrean_terpanjang": int(sesudah["antre_terpanjang"])},
        "kesimpulan": kesimpulan,
        "model_versi": VERSI,
    }
