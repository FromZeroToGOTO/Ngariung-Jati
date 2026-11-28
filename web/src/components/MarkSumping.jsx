// Tanda daun Sumping.ai (dari paket aset login: logo/sumping-mark*.svg).
// varian "gelap" untuk latar terang (daun bata), "terang" untuk di atas foto (daun krem).
const WARNA = {
  gelap: { daun: "#8A3B12", tangkai: "#F5EBDD" },
  terang: { daun: "#F5EBDD", tangkai: "#3A2318" },
};

export default function MarkSumping({ varian = "gelap", ukuran = 40, className }) {
  const w = WARNA[varian];
  return (
    <svg className={className} width={ukuran} height={ukuran} viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      <path d="M60 6 C88 18 106 44 104 72 C102 98 82 114 60 114 C38 114 18 98 16 72 C14 44 32 18 60 6 Z" fill={w.daun} />
      <path d="M60 104 L60 78 C60 64 76 60 76 48" fill="none" stroke={w.tangkai} strokeWidth="7" strokeLinecap="round" />
      <path d="M60 96 L44 86 M60 96 L76 86 M60 82 L46 74" fill="none" stroke={w.tangkai} strokeWidth="5" strokeLinecap="round" />
      <circle cx="76" cy="37" r="9" fill="#E3B86A" />
    </svg>
  );
}
