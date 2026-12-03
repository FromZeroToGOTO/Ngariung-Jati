import { useState } from "react";

/**
 * Kotak angka yang bisa diketik langsung, dipakai di antara tombol [-] dan [+] (jumlah orang rombongan besar,
 * jumlah orang saat dudukkan, bagi rata tagihan), supaya angka besar tidak perlu ditekan plus berkali-kali.
 *
 * Ketikan disimpan sebagai teks dulu. Angka dikirim ke onUbah hanya kalau sudah di dalam batas, dan saat kolom
 * ditinggalkan nilainya dibulatkan ke batas terdekat (kosong -> nilai terakhir). Jadi mengetik "12" tidak sempat
 * mengirim "1" di tengah jalan. type="text" + inputMode numeric: keyboard angka di HP, tanpa angka yang berubah
 * sendiri saat halaman di-scroll seperti input type="number".
 */
export default function InputAngka({ nilai, min, maks, onUbah, label, disabled = false, className = "", ...lain }) {
  const [teks, setTeks] = useState(String(nilai));
  const [nilaiTerakhir, setNilaiTerakhir] = useState(nilai);
  // Nilai berubah dari luar (tombol - / +, atau pilihan lain): tampilkan nilai itu
  if (nilai !== nilaiTerakhir) {
    setNilaiTerakhir(nilai);
    setTeks(String(nilai));
  }

  function ubah(event) {
    const baru = event.target.value.replace(/\D/g, "").slice(0, String(maks).length);
    setTeks(baru);
    const angka = Number(baru);
    if (baru !== "" && angka >= min && angka <= maks && angka !== nilai) onUbah(angka);
  }

  function tinggalkan() {
    const akhir = teks === "" ? nilai : Math.min(maks, Math.max(min, Number(teks)));
    setTeks(String(akhir));
    if (akhir !== nilai) onUbah(akhir);
  }

  return (
    <input
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      autoComplete="off"
      className={`input-angka angka ${className}`.trim()}
      value={teks}
      onChange={ubah}
      onBlur={tinggalkan}
      onFocus={(event) => event.target.select()}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          // Enter = selesai mengetik, bukan mengirim formulir dengan angka setengah jadi
          event.preventDefault();
          tinggalkan();
        }
      }}
      aria-label={label}
      disabled={disabled}
      {...lain}
    />
  );
}
