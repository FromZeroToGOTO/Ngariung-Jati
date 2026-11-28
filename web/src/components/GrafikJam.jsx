import { useId, useLayoutEffect, useRef, useState } from "react";
import "./GrafikJam.css";

// Grafik per jam (SVG tanpa library): kolom dan/atau garis pada SATU sumbu (satuan sama), dengan legenda,
// tooltip saat hover / fokus keyboard, dan tampilan tabel sebagai padanan yang bisa dibaca semua orang.
// Spesifikasi tanda mengikuti panduan dataviz: kolom <= 24px dengan ujung atas membulat 4px dan pangkal persegi,
// garis 2px, titik >= 8px bercincin warna permukaan, garis bantu tipis, teks memakai warna teks (bukan warna seri).

const TINGGI = 220;
const KIRI = 34;
const KANAN = 8;
const ATAS = 12;
const BAWAH = 24;

/** Batas atas sumbu yang "bulat" dan garis bantunya (paling banyak 5 garis) */
function skalaY(maks) {
  const langkah = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((s) => Math.ceil(maks / s) <= 4) ?? 2000;
  const atas = Math.max(langkah, Math.ceil(maks / langkah) * langkah);
  return { atas, garis: Array.from({ length: atas / langkah + 1 }, (_, i) => i * langkah) };
}

/** Kolom: ujung data membulat, pangkal di garis dasar persegi */
function jalurKolom(x, y, lebar, tinggi) {
  if (tinggi <= 0) return "";
  const r = Math.min(4, lebar / 2, tinggi);
  return `M${x},${y + tinggi}V${y + r}Q${x},${y} ${x + r},${y}H${x + lebar - r}Q${x + lebar},${y} ${x + lebar},${y + r}V${y + tinggi}Z`;
}

function useLebar() {
  const ref = useRef(null);
  const [lebar, setLebar] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const pengamat = new ResizeObserver(([e]) => setLebar(Math.floor(e.contentRect.width)));
    pengamat.observe(el);
    return () => pengamat.disconnect();
  }, []);
  return [ref, lebar];
}

/**
 * baris: [{ jam: "12:00", ...nilai }]
 * seri: [{ kunci, label, bentuk: "kolom" | "garis", kelas, rentang?: (baris) => [bawah, atas] }]
 * Satu seri = tanpa kotak legenda (judul kartu sudah menamainya).
 */
export default function GrafikJam({ baris, seri, label, satuan = "grup" }) {
  const [ref, lebar] = useLebar();
  const [aktif, setAktif] = useState(null);
  const [tabel, setTabel] = useState(false);
  const idTabel = useId();

  const lebarPlot = Math.max(0, lebar - KIRI - KANAN);
  const tinggiPlot = TINGGI - ATAS - BAWAH;
  const band = baris.length ? lebarPlot / baris.length : 0;
  const nilaiSemua = baris.flatMap((b) => seri.flatMap((s) => [b[s.kunci] ?? 0, ...(s.rentang ? s.rentang(b) : [])]));
  const { atas, garis } = skalaY(Math.max(1, ...nilaiSemua));
  const y = (v) => ATAS + tinggiPlot - (v / atas) * tinggiPlot;
  const tengah = (i) => KIRI + band * i + band / 2;
  const kolom = seri.filter((s) => s.bentuk === "kolom");
  const lebarKolom = Math.min(24, (band * 0.7) / Math.max(1, kolom.length));
  const labelTiap = band < 34 ? 2 : 1; // jam berdesakan di HP: tampilkan selang-seling

  const isiTooltip = (b) =>
    seri.map((s) => {
      const r = s.rentang?.(b);
      return `${s.label}: ${b[s.kunci] ?? 0}${r ? ` (${r[0]}–${r[1]})` : ""}`;
    });
  // Tooltip di atas tanda tertinggi jam itu; kalau terlalu dekat puncak grafik, pindah ke bawahnya
  const barisAktif = aktif !== null ? baris[aktif] : null;
  const puncakAktif = barisAktif
    ? y(Math.max(...seri.flatMap((s) => [barisAktif[s.kunci] ?? 0, ...(s.rentang ? [s.rentang(barisAktif)[1]] : [])])))
    : 0;
  const tooltipDiBawah = puncakAktif < 96;

  return (
    <div className="grafik-jam">
      <div className="grafik-jam__atas">
        {seri.length > 1 ? (
          <ul className="grafik-jam__legenda">
            {seri.map((s) => (
              <li key={s.kunci}>
                <span className={`grafik-jam__kunci grafik-jam__kunci--${s.bentuk} ${s.kelas}`} aria-hidden="true" />
                {s.label}
              </li>
            ))}
          </ul>
        ) : (
          <span />
        )}
        <button type="button" className="tautan tautan--netral" aria-expanded={tabel} aria-controls={idTabel} onClick={() => setTabel((t) => !t)}>
          {tabel ? "Lihat grafik" : "Lihat tabel"}
        </button>
      </div>

      {tabel ? (
        <div className="grafik-jam__tabel-bungkus" id={idTabel}>
          <table className="grafik-jam__tabel">
            <caption className="tak-terlihat">{label}</caption>
            <thead>
              <tr>
                <th scope="col">Jam</th>
                {seri.map((s) => (
                  <th key={s.kunci} scope="col">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {baris.map((b) => (
                <tr key={b.jam}>
                  <th scope="row">{b.jam}</th>
                  {seri.map((s) => {
                    const r = s.rentang?.(b);
                    return (
                      <td key={s.kunci}>
                        {b[s.kunci] ?? 0}
                        {r && <span className="teks-redup"> ({r[0]}–{r[1]})</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={ref} className="grafik-jam__plot" onMouseLeave={() => setAktif(null)}>
          {lebar > 0 && (
            <svg width={lebar} height={TINGGI} role="img" aria-label={`${label}. Buka "Lihat tabel" untuk angka per jam.`}>
              {garis.map((g) => (
                <g key={g}>
                  <line className={g === 0 ? "grafik-jam__dasar" : "grafik-jam__bantu"} x1={KIRI} x2={lebar - KANAN} y1={y(g)} y2={y(g)} />
                  <text className="grafik-jam__sumbu" x={KIRI - 8} y={y(g)} dy="0.32em" textAnchor="end">
                    {g}
                  </text>
                </g>
              ))}
              {baris.map((b, i) =>
                i % labelTiap === 0 ? (
                  <text key={b.jam} className="grafik-jam__sumbu" x={tengah(i)} y={TINGGI - 6} textAnchor="middle">
                    {b.jam.slice(0, 2)}
                  </text>
                ) : null,
              )}
              {aktif !== null && <rect className="grafik-jam__sorot" x={KIRI + band * aktif} y={ATAS} width={band} height={tinggiPlot} />}

              {kolom.map((s, k) =>
                baris.map((b, i) => {
                  const nilai = b[s.kunci] ?? 0;
                  const x = tengah(i) - (lebarKolom * kolom.length) / 2 + k * lebarKolom + (kolom.length > 1 ? 1 : 0);
                  const lebarTanda = lebarKolom - (kolom.length > 1 ? 2 : 0);
                  return <path key={`${s.kunci}-${b.jam}`} className={`grafik-jam__kolom ${s.kelas}`} d={jalurKolom(x, y(nilai), lebarTanda, y(0) - y(nilai))} />;
                }),
              )}
              {seri
                .filter((s) => s.rentang)
                .map((s) =>
                  baris.map((b, i) => {
                    const [bawah, atasR] = s.rentang(b);
                    if (atasR === bawah) return null;
                    return (
                      <g key={`r-${s.kunci}-${b.jam}`} className="grafik-jam__rentang">
                        <line x1={tengah(i)} x2={tengah(i)} y1={y(bawah)} y2={y(atasR)} />
                        <line x1={tengah(i) - 4} x2={tengah(i) + 4} y1={y(atasR)} y2={y(atasR)} />
                        <line x1={tengah(i) - 4} x2={tengah(i) + 4} y1={y(bawah)} y2={y(bawah)} />
                      </g>
                    );
                  }),
                )}
              {seri
                .filter((s) => s.bentuk === "garis")
                .map((s) => (
                  <g key={s.kunci} className={s.kelas}>
                    <polyline className="grafik-jam__garis" points={baris.map((b, i) => `${tengah(i)},${y(b[s.kunci] ?? 0)}`).join(" ")} />
                    {baris.map((b, i) => (
                      <circle key={b.jam} className="grafik-jam__titik" cx={tengah(i)} cy={y(b[s.kunci] ?? 0)} r={aktif === i ? 5 : 4} />
                    ))}
                  </g>
                ))}

              {/* Area sentuh selebar satu jam: lebih besar dari tandanya, bisa difokus keyboard */}
              {baris.map((b, i) => (
                <rect
                  key={`h-${b.jam}`}
                  className="grafik-jam__sentuh"
                  x={KIRI + band * i}
                  y={ATAS}
                  width={band}
                  height={tinggiPlot + BAWAH}
                  tabIndex={0}
                  aria-label={`${b.jam}. ${isiTooltip(b).join(". ")}`}
                  onMouseEnter={() => setAktif(i)}
                  onFocus={() => setAktif(i)}
                  onBlur={() => setAktif(null)}
                />
              ))}
            </svg>
          )}
          {barisAktif && (
            <div
              className={"grafik-jam__tooltip" + (tooltipDiBawah ? " grafik-jam__tooltip--bawah" : "")}
              style={{ left: Math.min(Math.max(tengah(aktif), 80), lebar - 80), top: tooltipDiBawah ? puncakAktif + 12 : puncakAktif - 12 }}
              role="status"
            >
              <strong className="angka">{barisAktif.jam}</strong>
              {isiTooltip(barisAktif).map((t) => (
                <span key={t} className="angka">
                  {t} {satuan}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
