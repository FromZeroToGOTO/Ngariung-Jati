import { useState } from "react";
import { Link } from "react-router-dom";
import { formatRupiah, MAKS_ORANG } from "../lib/antrean";
import { PORSI, saranPorsi } from "../lib/porsi";
import Ikon from "./Ikon";
import PilihJumlahOrang from "./PilihJumlahOrang";
import "./PanduanPorsi.css";

const JENIS = [
  { kunci: "bakakak", nama: "Bakakak" },
  { kunci: "nila", nama: "Nila" },
];

const rentang = ({ min, maks }) => `${min}–${maks} orang`;
const isiSaran = (saran) => JENIS.filter((j) => saran[j.kunci] > 0);
const kalimatSaran = (saran) =>
  isiSaran(saran)
    .map((j) => `${saran[j.kunci]} ${j.nama.toLowerCase()}`)
    .join(" + ");

/** Total dari harga termurah tiap lauk, atau null kalau ada harga yang belum diketahui */
function hargaMulai(saran, lauk) {
  let total = 0;
  for (const j of isiSaran(saran)) {
    const harga = lauk?.[j.kunci]?.harga_mulai;
    if (harga == null) return null;
    total += saran[j.kunci] * harga;
  }
  return total;
}

/**
 * Panduan porsi rombongan di landing page: tamu mengisi jumlah orang, lalu melihat saran bakakak dan nila.
 * `lauk` = menu bakakak dan nila dari GET /public/menu (undefined saat dimuat atau gagal: saran tetap tampil tanpa
 * harga). `pajakPersen` dari GET /public/info.
 */
export default function PanduanPorsi({ lauk, pajakPersen }) {
  const [orang, setOrang] = useState(6);
  const [utama, ...lain] = saranPorsi(orang);
  const harga = utama && hargaMulai(utama, lauk);

  return (
    <section id="porsi" className="lp-wadah lp-bagian lp-dua lp-dua--atas" aria-labelledby="judul-porsi">
      <div className="lp-tumpuk" data-muncul="">
        <p className="lp-kicker">Panduan porsi</p>
        <h2 id="judul-porsi" className="lp-judul">
          Datang berapa orang?
        </h2>
        <p className="lp-paragraf">
          Satu bakakak cukup untuk sekitar {rentang(PORSI.bakakak)}, satu nila untuk sekitar {rentang(PORSI.nila)}. Isi
          jumlah orang untuk melihat saran pesanannya.
        </p>
        <div className="porsi__isian">
          <span id="porsi-jumlah-label" className="porsi__label">
            Jumlah orang
          </span>
          <PilihJumlahOrang nilai={orang} onUbah={setOrang} maks={MAKS_ORANG} idLabel="porsi-jumlah-label" />
        </div>
      </div>

      <div className="porsi__nota" data-muncul="" style={{ "--tunda": "150ms" }}>
        <div aria-live="polite">
          <p className="porsi__untuk angka">Saran untuk {orang} orang</p>

          {utama ? (
            <>
              <ul className="porsi__utama">
                {isiSaran(utama).map((j) => (
                  <li key={j.kunci}>
                    <span className="porsi__jumlah angka">{utama[j.kunci]}</span>
                    <span className="porsi__nama">
                      {j.nama}
                      {lauk?.[j.kunci]?.bisa_dipesan === false && <small>Habis hari ini</small>}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="porsi__cukup angka">Cukup untuk sekitar {rentang(utama)}</p>
              {harga !== null && (
                <p className="porsi__harga">
                  <span>Mulai dari</span>
                  <strong className="angka">{formatRupiah(harga)}</strong>
                </p>
              )}

              {lain.length > 0 && (
                <div className="porsi__lain">
                  <p>Atau pilih</p>
                  <ul>
                    {lain.map((s) => {
                      const hargaLain = hargaMulai(s, lauk);
                      return (
                        <li key={kalimatSaran(s)}>
                          <span>
                            <strong className="angka">{kalimatSaran(s)}</strong>{" "}
                            <small className="angka">sekitar {rentang(s)}</small>
                          </span>
                          {hargaLain !== null && <span className="angka">mulai {formatRupiah(hargaLain)}</span>}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </>
          ) : (
            <p className="porsi__kosong">
              Bakakak dan nila porsinya untuk dimakan bersama. Kalau datang sendiri, pilih menu lain yang dijual per
              porsi.
            </p>
          )}
        </div>

        {utama && (
          <p className="porsi__catatan">
            Porsi ini perkiraan.
            {harga !== null && (
              <>
                {" "}
                Harga dihitung dari ukuran termurah, belum termasuk {pajakPersen > 0 && `pajak ${pajakPersen}%, `}nasi,
                sambal, dan minuman.
              </>
            )}
          </p>
        )}

        <div className="lp-tombol-baris">
          <Link className="lp-tombol lp-tombol--garis" to="/menu">
            Lihat semua menu
          </Link>
          {utama && (
            <Link className="lp-tombol lp-tombol--utama" to="/booking">
              <Ikon nama="kalender" ukuran={18} />
              Booking tempat
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}
