import MarkSumping from "./MarkSumping";

const UKURAN_TANDA = { kecil: 28, sedang: 40, besar: 44 };

/**
 * Logo Sumping.ai: tanda daun + tulisan "sumping.ai" (Playfair Display).
 * varian "terang" untuk latar gelap/foto (".ai" emas), "gelap" untuk latar terang (".ai" terra).
 * ukuran: kecil (bar staf), sedang (kepala halaman pelanggan), besar (panel login).
 */
export default function LogoSumping({ varian = "gelap", ukuran = "sedang" }) {
  return (
    <span className={`logo-sumping logo-sumping--${varian} logo-sumping--${ukuran}`}>
      <MarkSumping varian={varian} ukuran={UKURAN_TANDA[ukuran]} />
      <span className="logo-sumping__teks">
        sumping<span>.ai</span>
      </span>
    </span>
  );
}
