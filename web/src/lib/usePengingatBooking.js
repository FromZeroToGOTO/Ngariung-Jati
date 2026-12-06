import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { bunyikan, siapkanAudio } from "./bunyi";
import { useSoketStaf } from "./useSoketStaf";

/**
 * Pengingat booking di halaman staf (revisi tim 7 Des), dipakai KerangkaStaf:
 *   - backend mengirim `booking:pengingat` ke room reception sekitar 30 menit sebelum jam booking (sekali per booking)
 *   - hanya perangkat yang MENYALAKAN "Pengingat booking" yang berbunyi dan menampilkan kartu pengingat, jadi yang
 *     tidak sedang menangani booking (mis. manager sedang rapat) tidak terganggu. Pilihan disimpan di perangkat ini.
 *   - kartu tetap tampil sampai ditutup (disimpan di sessionStorage, jadi tidak hilang saat pindah halaman)
 * Browser hanya mengizinkan suara setelah pengguna mengeklik sesuatu: konteks audio dibuat saat tombol dinyalakan,
 * atau pada klik pertama di halaman kalau pengingat sudah menyala dari sebelumnya.
 */
export const PERAN_PENGINGAT_BOOKING = ["penerima_tamu", "waiters", "manager"];

const KUNCI_NYALA = "sumping.pengingat-booking";
const KUNCI_DAFTAR = "sumping.pengingat-booking.daftar";

const baca = (penyimpanan, kunci, bawaan) => {
  try {
    const nilai = penyimpanan.getItem(kunci);
    return nilai === null ? bawaan : JSON.parse(nilai);
  } catch {
    return bawaan; // penyimpanan diblokir (mode privat) atau isinya rusak
  }
};

const simpan = (penyimpanan, kunci, nilai) => {
  try {
    penyimpanan.setItem(kunci, JSON.stringify(nilai));
  } catch {
    // Tidak tersimpan: tetap berlaku sampai halaman ditutup
  }
};

export function usePengingatBooking() {
  const { user } = useAuth();
  const tersedia = PERAN_PENGINGAT_BOOKING.includes(user?.peran);
  const [nyala, setNyala] = useState(() => tersedia && baca(localStorage, KUNCI_NYALA, false) === true);
  const [daftar, setDaftar] = useState(() => (tersedia ? baca(sessionStorage, KUNCI_DAFTAR, []) : []));
  const audio = useRef(null);

  // Sudah menyala dari kunjungan sebelumnya: siapkan suara pada klik pertama (aturan autoplay browser)
  useEffect(() => {
    if (!nyala || audio.current) return undefined;
    const siapkan = () => {
      audio.current = siapkanAudio(audio.current);
    };
    document.addEventListener("pointerdown", siapkan, { once: true });
    return () => document.removeEventListener("pointerdown", siapkan);
  }, [nyala]);

  const ubahDaftar = useCallback((ubah) => {
    setDaftar((lama) => {
      const baru = ubah(lama);
      simpan(sessionStorage, KUNCI_DAFTAR, baru);
      return baru;
    });
  }, []);

  /** Dipanggil dari klik tombol, jadi suara boleh dibuat di sini; bunyi uji sekali saat dinyalakan */
  const ubahNyala = () => {
    const baru = !nyala;
    setNyala(baru);
    simpan(localStorage, KUNCI_NYALA, baru);
    if (baru) {
      audio.current = siapkanAudio(audio.current);
      bunyikan(audio.current);
    } else {
      ubahDaftar(() => []);
    }
  };

  const tutup = (id) => ubahDaftar((lama) => lama.filter((p) => p.id !== id));

  useSoketStaf({
    "booking:pengingat": (isi) => {
      if (!tersedia || !nyala) return;
      bunyikan(audio.current);
      // Bunyi kedua sesaat kemudian supaya lebih terdengar di restoran yang ramai
      setTimeout(() => bunyikan(audio.current), 700);
      ubahDaftar((lama) => [isi, ...lama.filter((p) => p.id !== isi.id)].slice(0, 5));
    },
  });

  return { tersedia, nyala, ubahNyala, daftar, tutup };
}
