// Bunyi notifikasi singkat lewat Web Audio (tanpa file suara), untuk dapur dan waiters.
// Browser hanya mengizinkan suara setelah pengguna mengeklik sesuatu, jadi konteks dibuat saat tombol
// "Nyalakan bunyi" ditekan, lalu dipakai ulang.

/** Buat (atau lanjutkan) konteks audio. Panggil dari dalam klik. Mengembalikan null kalau tidak didukung */
export function siapkanAudio(konteksLama) {
  const Konteks = window.AudioContext ?? window.webkitAudioContext;
  if (!Konteks) return null;
  const konteks = konteksLama ?? new Konteks();
  void konteks.resume();
  return konteks;
}

/** Dua nada pendek naik (pesanan baru / siap diantar) */
export function bunyikan(konteks) {
  if (!konteks) return;
  const mulai = konteks.currentTime;
  for (const [i, frek] of [880, 1175].entries()) {
    const osc = konteks.createOscillator();
    const gain = konteks.createGain();
    osc.frequency.value = frek;
    gain.gain.setValueAtTime(0.0001, mulai + i * 0.18);
    gain.gain.exponentialRampToValueAtTime(0.25, mulai + i * 0.18 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, mulai + i * 0.18 + 0.16);
    osc.connect(gain).connect(konteks.destination);
    osc.start(mulai + i * 0.18);
    osc.stop(mulai + i * 0.18 + 0.17);
  }
}
