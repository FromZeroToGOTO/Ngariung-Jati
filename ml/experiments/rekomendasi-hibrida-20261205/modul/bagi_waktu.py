"""bagi_waktu.py: pembelahan berbasis HARI dengan penjaga holdout.

Dua fungsi publik:

``bagi_pengembangan_holdout(df, frac_holdout=0.2)``
    Memotong di batas hari. 20% hari terakhir menjadi holdout. Holdout HANYA
    dikembalikan bila ``izin_holdout=True`` dan berkas penanda ``holdout-terbuka.lock`` ada.
    Berkas kunci itu baru dibuat di R5, jadi pada R2-R4 pemanggilan holdout
    harus gagal.

``lipatan_berurutan(df_dev, n=5, embargo_hari=1)``
    Rolling-origin di dalam data pengembangan. Blok uji sama panjang, dipisah
    embargo, latih selalu mulai dari hari pertama (origin menggelinding).

Semua assert menegakkan aturan PRA_REGISTRASI dan kegagalannya berisik.
"""

from __future__ import annotations

import pathlib

import pandas as pd

#: Nama berkas kunci. Baru boleh dibuat di R5 sesudah keputusan model dikunci.
NAMA_KUNCI = "holdout-terbuka.lock"

#: Lokasi kunci: di dalam folder protokol_v2.
DIR_KUNCI = pathlib.Path(__file__).resolve().parent

#: Blok uji per lipatan, dari tabel PRA_REGISTRASI (15 hari).
BLOK_HARI_BAKU = 15

#: Batas hari yang ditetapkan PRA_REGISTRASI, untuk diperiksa ulang tiap jalan.
BATAS_PRA = [
    ("2026-07-27", "2026-08-18", "2026-08-19", "2026-08-20", "2026-09-03", 23),
    ("2026-07-27", "2026-09-02", "2026-09-03", "2026-09-04", "2026-09-18", 38),
    ("2026-07-27", "2026-09-17", "2026-09-18", "2026-09-19", "2026-10-03", 53),
    ("2026-07-27", "2026-10-02", "2026-10-03", "2026-10-04", "2026-10-18", 68),
    ("2026-07-27", "2026-10-17", "2026-10-18", "2026-10-19", "2026-11-02", 83),
]


def _hari(df: pd.DataFrame) -> list[str]:
    """Daftar tanggal unik terurut menaik."""
    return sorted(df["tanggal"].unique().tolist())


def _potong(df: pd.DataFrame, hari: list[str]) -> pd.DataFrame:
    """Ambil baris yang tanggalnya ada di ``hari``."""
    return df.loc[df["tanggal"].isin(hari)].copy()


def _periksa_tak_terbelah(kiri: pd.DataFrame, kanan: pd.DataFrame,
                          nama_kiri: str, nama_kanan: str) -> None:
    """Assert (a): tidak ada kunjungan_id di dua blok."""
    iris = set(kiri["kunjungan_id"]) & set(kanan["kunjungan_id"])
    if iris:
        contoh = sorted(iris)[:5]
        raise ValueError(
            f"kunjungan_id muncul di {nama_kiri} DAN {nama_kanan}: "
            f"{len(iris)} kunjungan, contoh {contoh}"
        )


def bagi_pengembangan_holdout(
    df: pd.DataFrame,
    frac_holdout: float = 0.2,
    izin_holdout: bool = False,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Potong ``df`` di batas hari menjadi (pengembangan, holdout).

    Args:
        df: keluaran :func:`data_v2.muat_unit`.
        frac_holdout: fraksi hari terakhir untuk holdout.
        izin_holdout: harus ``True`` dan berkas kunci harus ada, kalau tidak
            pemanggilan gagal. Ini penjaga supaya holdout tidak tersentuh
            sebelum R5.

    Returns:
        ``(df_dev, df_holdout)``.

    Raises:
        PermissionError: bila holdout diminta tanpa izin atau tanpa berkas kunci.
        ValueError: bila fraksi tidak masuk akal, atau ada kunjungan terbelah.
    """
    if not 0.0 < frac_holdout < 1.0:
        raise ValueError(f"frac_holdout harus di antara 0 dan 1, bukan {frac_holdout!r}")
    if "tanggal" not in df.columns or "kunjungan_id" not in df.columns:
        raise ValueError("df harus punya kolom tanggal dan kunjungan_id")

    hari = _hari(df)
    if len(hari) < 5:
        raise ValueError(f"hari terlalu sedikit untuk dipotong: {len(hari)}")
    n_holdout = max(1, int(round(len(hari) * frac_holdout)))
    hari_dev, hari_holdout = hari[:-n_holdout], hari[-n_holdout:]

    # --- penjaga holdout: dua syarat, keduanya wajib -------------------------
    kunci = DIR_KUNCI / NAMA_KUNCI
    if izin_holdout is not True:
        raise PermissionError(
            "holdout tidak boleh diakses tanpa izin_holdout=True"
        )
    if not kunci.exists():
        raise PermissionError(
            f"holdout terkunci: berkas penanda {kunci} tidak ada"
        )

    df_dev = _potong(df, hari_dev)
    df_hold = _potong(df, hari_holdout)

    # --- assert (a) dan (b) --------------------------------------------------
    _periksa_tak_terbelah(df_dev, df_hold, "pengembangan", "holdout")
    if max(df_dev["tanggal"]) >= min(df_hold["tanggal"]):
        raise ValueError(
            f"batas hari kacau: max tanggal pengembangan {max(df_dev['tanggal'])} "
            f">= min tanggal holdout {min(df_hold['tanggal'])}"
        )
    return df_dev, df_hold


def lipatan_berurutan(
    df_dev: pd.DataFrame,
    n: int = 5,
    embargo_hari: int = 1,
    blok_hari: int = BLOK_HARI_BAKU,
    periksa_pra: bool = True,
) -> list[dict]:
    """Rolling-origin ``n`` lipatan di dalam data pengembangan.

    Blok uji sama panjang (``blok_hari`` hari), dipisah ``embargo_hari`` hari dari
    latih. Latih selalu mulai dari hari pertama pengembangan.

    Args:
        df_dev: data pengembangan (HANYA ini, tidak boleh memuat holdout).
        n: jumlah lipatan.
        embargo_hari: jeda hari antara akhir latih dan awal uji.
        blok_hari: panjang blok uji.
        periksa_pra: periksa batas hasil terhadap tabel PRA_REGISTRASI.

    Returns:
        List dict per lipatan: ``nomor``, ``df_latih``, ``df_uji``,
        ``tanggal_latih``, ``tanggal_uji``, ``tanggal_embargo``, ``hari_latih``.

    Raises:
        ValueError: bila hari tidak cukup, atau assert (a) atau (b) gagal.
    """
    if n < 1:
        raise ValueError(f"n harus >= 1, bukan {n!r}")
    if embargo_hari < 0:
        raise ValueError(f"embargo_hari tidak boleh negatif: {embargo_hari!r}")
    if blok_hari < 1:
        raise ValueError(f"blok_hari harus >= 1, bukan {blok_hari!r}")

    hari = _hari(df_dev)
    perlu = n * blok_hari + n * embargo_hari + 1
    if len(hari) < perlu:
        raise ValueError(
            f"hari pengembangan tidak cukup: ada {len(hari)}, butuh minimal {perlu}"
        )

    mulai_uji = len(hari) - n * blok_hari
    lipatan: list[dict] = []

    for i in range(n):
        awal = mulai_uji + i * blok_hari
        akhir = awal + blok_hari
        hari_uji = hari[awal:akhir]
        hari_embargo = hari[awal - embargo_hari:awal] if embargo_hari else []
        batas_latih = awal - embargo_hari
        hari_latih = hari[:batas_latih]
        if not hari_latih:
            raise ValueError(f"lipatan {i+1}: hari latih kosong")

        df_latih = _potong(df_dev, hari_latih)
        df_uji = _potong(df_dev, hari_uji)
        if len(df_uji) == 0:
            raise ValueError(f"lipatan {i+1}: tidak ada order di blok uji")
        if len(df_latih) == 0:
            raise ValueError(f"lipatan {i+1}: tidak ada order di blok latih")

        # --- assert (a): kunjungan tidak boleh ada di dua blok ---------------
        _periksa_tak_terbelah(df_latih, df_uji, f"latih lipatan {i+1}",
                              f"uji lipatan {i+1}")
        # --- assert (a'): embargo tidak boleh memuat order latih maupun uji --
        if hari_embargo:
            _periksa_tak_terbelah(
                _potong(df_dev, hari_embargo), df_latih,
                f"embargo lipatan {i+1}", f"latih lipatan {i+1}")
            _periksa_tak_terbelah(
                _potong(df_dev, hari_embargo), df_uji,
                f"embargo lipatan {i+1}", f"uji lipatan {i+1}")
        # --- assert (b): batas waktu harus tegas -----------------------------
        if not max(df_latih["tanggal"]) < min(df_uji["tanggal"]):
            raise ValueError(
                f"lipatan {i+1}: max tanggal latih {max(df_latih['tanggal'])} "
                f"tidak < min tanggal uji {min(df_uji['tanggal'])}"
            )

        lipatan.append({
            "nomor": i + 1,
            "df_latih": df_latih,
            "df_uji": df_uji,
            "tanggal_latih": (hari_latih[0], hari_latih[-1]),
            "tanggal_embargo": tuple(hari_embargo),
            "tanggal_uji": (hari_uji[0], hari_uji[-1]),
            "hari_latih": len(hari_latih),
            "hari_uji": len(hari_uji),
        })

    # --- periksa terhadap tabel PRA_REGISTRASI -------------------------------
    if periksa_pra and n == 5 and embargo_hari == 1 and blok_hari == BLOK_HARI_BAKU:
        for lp, acuan in zip(lipatan, BATAS_PRA):
            a_lat0, a_lat1, a_emb, a_uj0, a_uj1, a_n = acuan
            hasil = (lp["tanggal_latih"][0], lp["tanggal_latih"][1],
                     lp["tanggal_embargo"][0] if lp["tanggal_embargo"] else None,
                     lp["tanggal_uji"][0], lp["tanggal_uji"][1], lp["hari_latih"])
            if hasil != (a_lat0, a_lat1, a_emb, a_uj0, a_uj1, a_n):
                raise ValueError(
                    f"lipatan {lp['nomor']} menyimpang dari PRA_REGISTRASI:\n"
                    f"  hasil : {hasil}\n  acuan : {(a_lat0,a_lat1,a_emb,a_uj0,a_uj1,a_n)}"
                )

    # --- pastikan blok uji tidak saling tumpang tindih -----------------------
    for i in range(len(lipatan) - 1):
        a, b = lipatan[i], lipatan[i + 1]
        if set(a["tanggal_uji"]) & set(b["tanggal_uji"]):
            raise ValueError(f"blok uji lipatan {a['nomor']} dan {b['nomor']} tumpang tindih")

    return lipatan


def main() -> None:
    import data_v2

    df = data_v2.muat_unit()
    print("=== bagi_waktu ===")
    print(f"jumlah order: {len(df):,} | hari: {df['tanggal'].nunique()}")

    print("\n--- penjaga holdout ---")
    for izin in (False, True):
        try:
            bagi_pengembangan_holdout(df, izin_holdout=izin)
            print(f"  izin_holdout={izin}: LOLOS (tidak seharusnya pada R2)")
        except PermissionError as e:
            print(f"  izin_holdout={izin}: ditolak benar -> {e}")

    # potong pengembangan TANPA meminta holdout: pakai fraksi internal
    hari = _hari(df)
    n_hold = max(1, int(round(len(hari) * 0.2)))
    df_dev = _potong(df, hari[:-n_hold])
    print(f"\ndata pengembangan: {len(df_dev):,} order | "
          f"{df_dev['tanggal'].nunique()} hari | "
          f"{df_dev['tanggal'].min()} .. {df_dev['tanggal'].max()}")
    print(f"hari holdout yang TIDAK disentuh: {n_hold} "
          f"({hari[-n_hold]} .. {hari[-1]})")

    print("\n--- 5 lipatan rolling-origin ---")
    lap = lipatan_berurutan(df_dev, n=5, embargo_hari=1)
    print(f"{'lip':>4} {'latih':>25} {'embargo':>12} {'uji':>25} "
          f"{'hari':>5} {'order latih':>12} {'order uji':>10}")
    for l in lap:
        print(f"{l['nomor']:>4} "
              f"{l['tanggal_latih'][0]}..{l['tanggal_latih'][1]} "
              f"{l['tanggal_embargo'][0]:>12} "
              f"{l['tanggal_uji'][0]}..{l['tanggal_uji'][1]} "
              f"{l['hari_latih']:>5} {len(l['df_latih']):>12,} {len(l['df_uji']):>10,}")

    print("\n--- semua assert lolos ---")
    tot_uji = sum(len(l["df_uji"]) for l in lap)
    hari_uji: set[str] = set()
    for l in lap:
        hari_uji |= set(l["df_uji"]["tanggal"].unique().tolist())
    print(f"  cakupan hari uji: {len(hari_uji)} hari, {tot_uji:,} order")
    for l in lap:
        print(f"    lipatan {l['nomor']}: {len(l['df_uji']):,} order, "
              f"{l['df_uji']['kunjungan_id'].nunique():,} kunjungan")
    semua_kunj = [set(l["df_uji"]["kunjungan_id"]) for l in lap]
    print(f"  kunjungan uji total (gabungan): {len(set().union(*semua_kunj)):,}")
    print(f"  lipatan uji saling lepas hari  : "
          f"{all(not (set(lap[i]['df_uji']['tanggal']) & set(lap[i+1]['df_uji']['tanggal'])) for i in range(len(lap)-1))}")
    print(f"  batas PRA_REGISTRASI: COCOK untuk kelima lipatan")

    print("\n--- penjaga holdout tetap menolak SETELAH lipatan dibuat ---")
    try:
        bagi_pengembangan_holdout(df, izin_holdout=True)
    except PermissionError as e:
        print(f"  ditolak: {e}")


if __name__ == "__main__":
    main()
