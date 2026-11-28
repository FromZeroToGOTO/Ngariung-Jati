// Ciri khas Ngariung Jati: nomor antrean selalu tampil sebagai potongan tiket bersobekan
// (takik setengah lingkaran di kiri-kanan). Dipakai hanya untuk nomor antrean.
export default function NomorTiket({ nomor, ukuran = "kecil", aksen = false }) {
  const kelas = ["nomor-tiket", ukuran === "sedang" && "nomor-tiket--sedang", aksen && "nomor-tiket--aksen"]
    .filter(Boolean)
    .join(" ");
  return (
    <span className={kelas}>
      <span className="tak-terlihat">Nomor antrean </span>
      {nomor}
    </span>
  );
}
