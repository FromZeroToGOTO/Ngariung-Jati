import { Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import { ToastProvider } from "./context/ToastContext";
import PenjagaGalat from "./components/PenjagaGalat";
import RuteStaf from "./components/RuteStaf";
import { lazyHalaman } from "./lib/muatHalaman";

// Setiap halaman dimuat saat dibuka (code splitting): pelanggan yang scan QR lewat data seluler tidak ikut
// mengunduh halaman staf (Kitchen Display, kasir) maupun library QR. lazyHalaman = lazy + muat ulang otomatis bila
// file halaman gagal diunduh (mis. tab lama setelah deploy), lihat lib/muatHalaman.js.
const HalamanAnalitik = lazyHalaman(() => import("./pages/HalamanAnalitik"));
const HalamanAntrean = lazyHalaman(() => import("./pages/HalamanAntrean"));
const HalamanBeranda = lazyHalaman(() => import("./pages/HalamanBeranda"));
const HalamanBooking = lazyHalaman(() => import("./pages/HalamanBooking"));
const HalamanResetSandi = lazyHalaman(() => import("./pages/HalamanResetSandi"));
const HalamanBookingStaf = lazyHalaman(() => import("./pages/HalamanBookingStaf"));
const HalamanCatatPesanan = lazyHalaman(() => import("./pages/HalamanCatatPesanan"));
const HalamanCekBooking = lazyHalaman(() => import("./pages/HalamanCekBooking"));
const HalamanDaftarAntrean = lazyHalaman(() => import("./pages/HalamanDaftarAntrean"));
const HalamanDapur = lazyHalaman(() => import("./pages/HalamanDapur"));
const HalamanDasborManager = lazyHalaman(() => import("./pages/HalamanDasborManager"));
const HalamanKasir = lazyHalaman(() => import("./pages/HalamanKasir"));
const HalamanKelolaMenu = lazyHalaman(() => import("./pages/HalamanKelolaMenu"));
const HalamanKunjungan = lazyHalaman(() => import("./pages/HalamanKunjungan"));
const HalamanLogin = lazyHalaman(() => import("./pages/HalamanLogin"));
const HalamanMeja = lazyHalaman(() => import("./pages/HalamanMeja"));
const HalamanMenu = lazyHalaman(() => import("./pages/HalamanMenu"));
const HalamanMenuHabis = lazyHalaman(() => import("./pages/HalamanMenuHabis"));
const HalamanStok = lazyHalaman(() => import("./pages/HalamanStok"));
const HalamanPengaturan = lazyHalaman(() => import("./pages/HalamanPengaturan"));
const HalamanPreOrder = lazyHalaman(() => import("./pages/HalamanPreOrder"));
const HalamanQrMeja = lazyHalaman(() => import("./pages/HalamanQrMeja"));
const HalamanScanMeja = lazyHalaman(() => import("./pages/HalamanScanMeja"));
const HalamanStatusAntrean = lazyHalaman(() => import("./pages/HalamanStatusAntrean"));
const HalamanStatusBooking = lazyHalaman(() => import("./pages/HalamanStatusBooking"));
const HalamanSurvei = lazyHalaman(() => import("./pages/HalamanSurvei"));
const HalamanWaiters = lazyHalaman(() => import("./pages/HalamanWaiters"));

function MemuatHalaman() {
  return (
    <p className="memeriksa" role="status">
      <span className="spinner" aria-hidden="true" />
      Memuat
    </p>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          {/* Galat halaman atau file halaman gagal dimuat: layar "Muat ulang", bukan layar putih (S6) */}
          <PenjagaGalat>
            <Suspense fallback={<MemuatHalaman />}>
              <Routes>
                {/* Publik */}
                <Route path="/login" element={<HalamanLogin />} />
                <Route path="/reset-password" element={<HalamanResetSandi />} />

                {/* Pelanggan (tanpa login), di luar RuteStaf. Beranda untuk yang membuka alamat situs langsung;
                    QR di pintu masuk -> /antrean */}
                <Route path="/" element={<HalamanBeranda />} />
                <Route path="/antrean" element={<HalamanDaftarAntrean />} />
                <Route path="/antrean/:token" element={<HalamanStatusAntrean />} />
                <Route path="/antrean/:token/pesan" element={<HalamanPreOrder />} />
                <Route path="/booking" element={<HalamanBooking />} />
                <Route path="/booking/cek" element={<HalamanCekBooking />} />
                <Route path="/booking/:token" element={<HalamanStatusBooking />} />
                <Route path="/menu" element={<HalamanMenu />} />
                {/* QR di meja -> /m/:qrToken -> /kunjungan/:token (pesan, pantau pesanan) */}
                <Route path="/m/:qrToken" element={<HalamanScanMeja />} />
                <Route path="/kunjungan/:token" element={<HalamanKunjungan />} />

                {/* Staf: wajib login + peran sesuai. Manager boleh membuka semua halaman staf (kontrak API) */}
                {/* Waiters juga mengurus tamu datang, booking, dan meja (30 Nov) */}
                <Route element={<RuteStaf peranDiizinkan={["penerima_tamu", "waiters", "manager"]} />}>
                  <Route path="/penerima-tamu" element={<HalamanAntrean />} />
                  <Route path="/penerima-tamu/meja" element={<HalamanMeja />} />
                  <Route path="/penerima-tamu/booking" element={<HalamanBookingStaf />} />
                </Route>
                <Route element={<RuteStaf peranDiizinkan={["waiters", "manager"]} />}>
                  <Route path="/waiters" element={<HalamanWaiters />} />
                  <Route path="/waiters/pesan/:id" element={<HalamanCatatPesanan />} />
                </Route>
                <Route element={<RuteStaf peranDiizinkan={["dapur", "manager"]} />}>
                  <Route path="/dapur" element={<HalamanDapur />} />
                </Route>
                <Route element={<RuteStaf peranDiizinkan={["waiters", "dapur", "manager"]} />}>
                  <Route path="/menu-habis" element={<HalamanMenuHabis />} />
                </Route>
                {/* Stok porsi: semua staf boleh melihat (1 Des) */}
                <Route element={<RuteStaf peranDiizinkan={["penerima_tamu", "waiters", "dapur", "kasir", "manager"]} />}>
                  <Route path="/stok" element={<HalamanStok />} />
                </Route>
                <Route element={<RuteStaf peranDiizinkan={["kasir", "manager"]} />}>
                  <Route path="/kasir" element={<HalamanKasir />} />
                </Route>
                <Route element={<RuteStaf peranDiizinkan={["manager"]} />}>
                  <Route path="/manager" element={<HalamanDasborManager />} />
                  <Route path="/manager/qr-meja" element={<HalamanQrMeja />} />
                  <Route path="/manager/menu" element={<HalamanKelolaMenu />} />
                  <Route path="/manager/analitik" element={<HalamanAnalitik />} />
                  <Route path="/manager/survei" element={<HalamanSurvei />} />
                  <Route path="/manager/pengaturan" element={<HalamanPengaturan />} />
                </Route>

                {/* Alamat tidak dikenal -> beranda (ada tautan "Masuk sebagai staf") */}
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </PenjagaGalat>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
