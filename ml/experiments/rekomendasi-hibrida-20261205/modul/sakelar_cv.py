"""Sakelar CV untuk uji coba cepat.

Permintaan user 1 Desember 2026: "untuk penyusunan model nonaktifkan CV terlebih
dahulu (dikomentar), gunakan default model dulu saja untuk uji coba lalu gunakan CV
bila sudah evaluasi dan implementasi."

Cara pakai: modul pemanggil CV (misalnya `task4_ease.pilih_lambda`,
`b5_r4.pilih_C`) memeriksa `PAKAI_CV` di sini. Bila False, fungsi langsung
mengembalikan nilai default TANPA menyentuh satu lipatan internal pun.

Kenapa berupa berkas terpisah, bukan sekadar mengomentari badan fungsi:

- Mengomentari badan `pilih_lambda` membuat skrip lain yang masih memanggilnya
  menerima `None` lalu gagal jauh di dalam. Itu kegagalan yang membingungkan.
- Dengan sakelar, perilakunya eksplisit: CV dimatikan, nilai default dipakai, dan
  setiap pemakaian mencetak pemberitahuan supaya tidak ada yang mengira angka
  berasal dari CV.
- Saat CV dinyalakan kembali, tidak ada kode yang perlu dipulihkan dari komentar.

Nilai default diambil dari hasil CV yang SUDAH dijalankan dan dilaporkan, bukan
dikarang: lambda 10 terpilih pada kelima lipatan Task 4, C 1,0 terpilih pada 4 dari
5 lipatan R4. Jadi default ini bukan tebakan, melainkan hasil CV sebelumnya yang
dibekukan.
"""

from __future__ import annotations

#: False = CV dimatikan, pakai DEFAULT_* di bawah. True = CV jalan seperti biasa.
PAKAI_CV = False

#: Alasan yang dicetak saat CV dimatikan, supaya jejaknya jelas di log.
ALASAN_CV_MATI = (
    "CV dimatikan (PAKAI_CV=False). Nilai default dipakai untuk uji coba. "
    "Angka hasil TIDAK boleh dilaporkan sebagai hasil pemilihan hyperparameter."
)

#: Lambda EASE. Task 4 memilih 10,0 pada kelima lipatan.
DEFAULT_LAMBDA_EASE = 10.0

#: C regularisasi B5. R4 memilih 1,0 pada 4 dari 5 lipatan.
DEFAULT_C_B5 = 1.0

#: Ambang beban dapur. R3 memilih P80; pada data pengembangan P80 = 13.
DEFAULT_AMBANG_DAPUR_PERSENTIL = 80.0


def pesan_cv_mati(nama: str) -> str:
    """Kalimat pemberitahuan saat sebuah fungsi memakai default karena CV mati."""
    if not isinstance(nama, str) or not nama.strip():
        raise ValueError(f"nama harus string tidak kosong, bukan {nama!r}")
    return f"[CV MATI] {nama}: memakai nilai default. {ALASAN_CV_MATI}"


def periksa_konsisten(apakah_pakai_cv: bool) -> None:
    """Penjaga bila dua sumber sakelar berbeda pendapat.

    Dipakai modul yang punya sakelar sendiri (misalnya variabel lingkungan) supaya
    perbedaan setelan tidak lewat diam-diam.
    """
    if not isinstance(apakah_pakai_cv, bool):
        raise ValueError(f"sakelar harus bool, bukan {type(apakah_pakai_cv).__name__}")
    if apakah_pakai_cv != PAKAI_CV:
        raise ValueError(
            f"sakelar tidak konsisten: berkas ini PAKAI_CV={PAKAI_CV}, "
            f"pemanggil mengirim {apakah_pakai_cv}. Perbaiki satu tempat saja."
        )


def main() -> None:
    """Uji kewajaran: nilai default ada, tipe benar, pesan terbentuk."""
    assert PAKAI_CV is False, "berkas ini dibuat untuk keadaan CV mati"
    assert DEFAULT_LAMBDA_EASE > 0
    assert DEFAULT_C_B5 > 0
    assert 0 < DEFAULT_AMBANG_DAPUR_PERSENTIL <= 100
    print(f"PAKAI_CV = {PAKAI_CV}")
    print(f"default lambda EASE : {DEFAULT_LAMBDA_EASE}")
    print(f"default C B5        : {DEFAULT_C_B5}")
    print(f"default ambang dapur: P{DEFAULT_AMBANG_DAPUR_PERSENTIL:.0f}")
    print()
    print(pesan_cv_mati("pilih_lambda"))
    # penjaga harus benar-benar menolak, bukan hanya punya docstring
    try:
        periksa_konsisten(True)
    except ValueError as e:
        print(f"\npenjaga menolak sakelar berbeda: {e}")
    else:
        raise AssertionError("periksa_konsisten tidak menolak True padahal PAKAI_CV=False")
    print("\nsemua uji kewajaran lulus")


if __name__ == "__main__":
    main()
