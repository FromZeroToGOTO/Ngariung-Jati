"""Uji Tugas 3: id pesanan dan kunjungan dibaca sebagai teks.

Dijalankan sebelum patch, uji ini HARUS gagal dengan
ValueError: invalid literal for int() with base 10: 'O000001'.
Sesudah patch, harus lulus.
"""

from __future__ import annotations

import pathlib
import sys

# Skrip ada di <eksperimen>/skrip/, akar eksperimen satu tingkat di atas.
W = pathlib.Path(__file__).resolve().parent.parent
sys.path[:] = [str(W / "modul"), str(W), str(pathlib.Path(__file__).resolve().parent)] + [
    p for p in sys.path if "site-packages" in p or p.endswith(("Lib", "lib", "DLLs"))]

import data_v2  # noqa: E402


def test_muat_unit_menerima_id_teks() -> None:
    """Id harus berupa teks apa adanya, bukan hasil int()."""
    df = data_v2.muat_unit()

    assert len(df) == 12740, f"jumlah order {len(df)}, harus 12740"
    assert df["order_id"].iloc[0] == "O000001", df["order_id"].iloc[0]
    assert str(df["kunjungan_id"].iloc[0]).startswith("V"), df["kunjungan_id"].iloc[0]
    assert df["order_id"].is_unique, "order_id harus unik"
    assert set(df.columns) == {"order_id", "kunjungan_id", "tanggal", "tipe_hari",
                              "jumlah_orang", "jam", "items"}, list(df.columns)


if __name__ == "__main__":
    try:
        test_muat_unit_menerima_id_teks()
    except ImportError as e:
        print(f"GAGAL impor: {e}")
        raise SystemExit(1)
    except AssertionError as e:
        print(f"GAGAL asersi: {e}")
        raise SystemExit(1)
    except ValueError as e:
        print(f"GAGAL nilai: {type(e).__name__}: {e}")
        raise SystemExit(1)
    print("LULUS")
