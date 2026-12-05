"""Tugas 6: baseline B1 dan B3 pada data final, lima lipatan berurutan.

Baseline lama (B1 = 0,581071) berasal dari 99 hari data v1, jadi tidak sah
dibandingkan dengan data ini. Skrip ini menghitung ulang pada 102 hari
pengembangan, dan tidak menyentuh holdout.

Aturan yang mengikat:
    - Lipatan memakai periksa_pra=False karena tabel PRA berisi tanggal data v1,
      lalu diganti assert struktur.
    - Konteks uji TIDAK boleh memuat target.
    - Hasil harus deterministik: dua kali jalan, SHA-256 sama.
"""

from __future__ import annotations

import hashlib
import json
import pathlib
import sys

# Skrip ada di <eksperimen>/skrip/, akar eksperimen satu tingkat di atas.
W = pathlib.Path(__file__).resolve().parent.parent
sys.path[:] = [str(W / "modul"), str(W), str(pathlib.Path(__file__).resolve().parent)] + [
    p for p in sys.path if "site-packages" in p or p.endswith(("Lib", "lib", "DLLs"))]

import baseline_v2 as BASE  # noqa: E402
import bagi_waktu as BW  # noqa: E402
import evaluasi_v2 as EV  # noqa: E402
import aturan as P1  # noqa: E402
import muat  # noqa: E402
from data_v2 import muat_unit  # noqa: E402

KUNCI = json.loads((W / "run_config.json").read_text(encoding="utf-8"))


def potong_dev(df):
    """Ambil hanya hari pengembangan, tanpa pernah menyentuh holdout.

    `bagi_waktu.bagi_pengembangan_holdout` menolak jalan tanpa izin, dan izin
    itu benar karena fungsi tersebut mengembalikan potongan holdout. Skrip ini
    tidak butuh holdout sama sekali sampai tugas 10, jadi hari holdout TIDAK
    diambil dan tidak pernah dibaca. Batasnya dihitung dari protokol, bukan
    dari fungsi itu, lalu diperiksa ulang di sini.

    Returns:
        (df_dev, daftar_hari_holdout) dengan holdout hanya berupa daftar
        tanggal, bukan baris data.
    """
    hari = sorted(df["tanggal"].unique().tolist())
    n_hold = KUNCI["holdout_hari"]
    assert len(hari) == KUNCI["jumlah_hari"], f"{len(hari)} hari, harus {KUNCI['jumlah_hari']}"
    hari_dev, hari_hold = hari[:len(hari) - n_hold], hari[len(hari) - n_hold:]
    assert len(hari_dev) == KUNCI["hari_dev"], f"{len(hari_dev)} hari dev, harus {KUNCI['hari_dev']}"
    assert len(hari_hold) == n_hold, len(hari_hold)
    assert max(hari_dev) < min(hari_hold), "batas hari dev dan holdout kacau"
    df_dev = df.loc[df["tanggal"].isin(hari_dev)].copy()
    ada = set(df_dev["tanggal"])
    assert not (ada & set(hari_hold)), "hari holdout bocor ke dev"
    return df_dev, hari_hold


def bangun_lipatan(df):
    """Bangun lima lipatan berurutan dan periksa strukturnya.

    Raises:
        AssertionError: bila struktur lipatan menyimpang dari protokol.
    """
    df_dev, hari_hold = potong_dev(df)
    lap = BW.lipatan_berurutan(
        df_dev, n=KUNCI["n_lipatan"], embargo_hari=KUNCI["embargo_hari"],
        blok_hari=KUNCI["blok_uji_hari"], periksa_pra=False)

    assert len(lap) == KUNCI["n_lipatan"], len(lap)
    for l in lap:
        n_hari = len(l["df_uji"]["tanggal"].unique())
        assert n_hari == KUNCI["blok_uji_hari"], f"lipatan {l['nomor']}: {n_hari} hari uji"
        assert max(l["df_latih"]["tanggal"]) < min(l["df_uji"]["tanggal"]), l["nomor"]
    for a, b in zip(lap, lap[1:]):
        assert not (set(a["df_uji"]["tanggal"]) & set(b["df_uji"]["tanggal"]))
    for l in lap:
        iris = set(l["df_latih"]["kunjungan_id"]) & set(l["df_uji"]["kunjungan_id"])
        assert not iris, f"lipatan {l['nomor']}: {len(iris)} kunjungan terbelah"
    return df_dev, hari_hold, lap


def saran_b1(urut, kon, k, menu):
    """Saran popularitas global, lewat aturan P1 yang sama dengan hibrida.

    Aturan P1 WAJIB dipakai di sini. Tanpa itu, baseline dan hibrida diukur
    dengan aturan operasional berbeda, dan selisihnya bukan mencerminkan model
    melainkan penyaring. Terukur: P1 mengubah isi lima saran pada 95,1% kasus.
    """
    return [m for m in P1.saring(list(urut), kon, menu) if m not in kon][:k]


def saran_b3(peringkat, baris, kon, k, menu):
    """Saran popularitas kondisional per tipe hari, jam, ukuran grup, lewat P1."""
    urut = BASE.b3_untuk(peringkat, baris["tipe_hari"], int(baris["jam"]),
                         int(baris["jumlah_orang"]))
    return [m for m in P1.saring(list(urut), kon, menu) if m not in kon][:k]


def main() -> None:
    df = muat_unit()
    menu = muat.muat_menu()
    df_dev, hari_hold, lap = bangun_lipatan(df)

    print("=== lipatan ===")
    print(f"  hari total {df['tanggal'].nunique()} | dev {df_dev['tanggal'].nunique()} "
          f"| holdout {len(hari_hold)} hari {hari_hold[0]}..{hari_hold[-1]} (tidak dibaca)")
    for l in lap:
        print(f"  f{l['nomor']}: latih {l['tanggal_latih'][0]}..{l['tanggal_latih'][1]} "
              f"({l['hari_latih']}h, {len(l['df_latih']):,} order) | "
              f"uji {l['tanggal_uji'][0]}..{l['tanggal_uji'][1]} "
              f"({l['df_uji']['tanggal'].nunique()}h, {len(l['df_uji']):,} order)")
    print(f"  order latih lipatan 1: {len(lap[0]['df_latih']):,}")

    # menu terwakili per lipatan (Fokus Pemeriksaan butir 2)
    print("\n=== menu terwakili per blok latih ===")
    for l in lap:
        ada = set()
        for it in l["df_latih"]["items"]:
            ada |= set(it)
        print(f"  f{l['nomor']}: {len(ada)}/53 menu"
              + (f" | hilang: {sorted(set(menu) - ada)}" if len(ada) < 53 else ""))

    hasil = {"B1": [], "B3": []}
    for l in lap:
        df_latih, df_uji = l["df_latih"], l["df_uji"]
        kon, tgt, idx = EV.holdout_multi_target(df_uji["items"].tolist(), seed=KUNCI["seed"])
        baris = df_uji.iloc[idx].reset_index(drop=True)
        assert len(kon) == len(tgt) == len(baris), (len(kon), len(tgt), len(baris))

        for a, b in zip(kon, tgt):
            assert not (set(a) & set(b)), "konteks memuat target"

        urut1 = BASE.b1_popularitas_53(df_latih)
        pr3 = BASE.b3_popularitas_kondisional(df_latih)

        s1, s3 = [], []
        for i, ker in enumerate(kon):
            r = baris.iloc[i]
            s1.append(saran_b1(urut1, ker, KUNCI["k"], menu))
            s3.append(saran_b3(pr3, r, ker, KUNCI["k"], menu))

        for nama, saran in (("B1", s1), ("B3", s3)):
            assert all(not (set(s) & set(kk)) for s, kk in zip(saran, kon)), \
                f"{nama}: saran memuat item konteks"
            hr = EV.hit_rate(saran, tgt, KUNCI["k"])
            assert hr > 0, f"{nama}: HR@5 nol padahal ada saran"
            rk = EV.ringkas_metrik(saran, tgt, nama)
            rk["lipatan"] = l["nomor"]
            rk["n_kasus"] = len(kon)
            hasil[nama].append(rk)
            print(f"  f{l['nomor']} {nama}: HR@5 {hr:.6f} "
                  f"P@5 {rk.get('P@5', 0):.6f} n={len(kon):,}")

    ringkas = {}
    for nama in ("B1", "B3"):
        hrs = [r["HR@5"] for r in hasil[nama]]
        ringkas[nama] = {
            "HR@5_rata": sum(hrs) / len(hrs),
            "HR@5_per_lipatan": hrs,
            "P@5_rata": sum(r.get("P@5", 0) for r in hasil[nama]) / len(hrs),
        }
        print(f"\n{nama}: HR@5 rata {ringkas[nama]['HR@5_rata']:.6f}")

    keluar = {
        "protokol": KUNCI,
        "catatan_aturan_p1": (
            "Baseline dan hibrida sama-sama melewati aturan P1. Tanpa penyamaan "
            "ini perbandingan tidak sah: P1 mengubah isi lima saran pada 95,1% kasus "
            "dan menurunkan HR@5 sekitar 0,130."),
        "lipatan": [{"nomor": l["nomor"], "tanggal_latih": l["tanggal_latih"],
                     "tanggal_uji": l["tanggal_uji"], "hari_latih": l["hari_latih"],
                     "n_latih": len(l["df_latih"]), "n_uji": len(l["df_uji"])} for l in lap],
        "per_lipatan": hasil,
        "ringkasan": ringkas,
    }
    teks = json.dumps(keluar, indent=2, ensure_ascii=False, sort_keys=True) + "\n"
    (W / "hasil" / "hasil_baseline.json").write_bytes(teks.encode("utf-8"))
    print(f"\nhasil_baseline.json sha256 {hashlib.sha256(teks.encode()).hexdigest()[:16]}")


if __name__ == "__main__":
    main()
