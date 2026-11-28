import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import { ToastProvider } from "./context/ToastContext";
import RuteStaf from "./components/RuteStaf";

// Setiap halaman dimuat saat dibuka (code splitting): pelanggan yang scan QR lewat data seluler tidak ikut
// mengunduh halaman staf (Kitchen Display, kasir) maupun library QR.
const HalamanAntrean = lazy(() => import("./pages/HalamanAntrean"));
const HalamanCatatPesanan = lazy(() => import("./pages/HalamanCatatPesanan"));
const HalamanDaftarAntrean = lazy(() => import("./pages/HalamanDaftarAntrean"));
const HalamanDapur = lazy(() => import("./pages/HalamanDapur"));
const HalamanKasir = lazy(() => import("./pages/HalamanKasir"));
const HalamanKunjungan = lazy(() => import("./pages/HalamanKunjungan"));
const HalamanLogin = lazy(() => import("./pages/HalamanLogin"));
const HalamanMeja = lazy(() => import("./pages/HalamanMeja"));
const HalamanMenu = lazy(() => import("./pages/HalamanMenu"));
const HalamanMenuHabis = lazy(() => import("./pages/HalamanMenuHabis"));
const HalamanQrMeja = lazy(() => import("./pages/HalamanQrMeja"));
const HalamanScanMeja = lazy(() => import("./pages/HalamanScanMeja"));
const HalamanSementara = lazy(() => import("./pages/HalamanSementara"));
const HalamanStatusAntrean = lazy(() => import("./pages/HalamanStatusAntrean"));
const HalamanSurvei = lazy(() => import("./pages/HalamanSurvei"));
const HalamanWaiters = lazy(() => import("./pages/HalamanWaiters"));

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
          <Suspense fallback={<MemuatHalaman />}>
            <Routes>
              {/* Publik */}
              <Route path="/login" element={<HalamanLogin />} />

              {/* Pelanggan (tanpa login), di luar RuteStaf. QR di pintu masuk -> /antrean */}
              <Route path="/antrean" element={<HalamanDaftarAntrean />} />
              <Route path="/antrean/:token" element={<HalamanStatusAntrean />} />
              <Route path="/menu" element={<HalamanMenu />} />
              {/* QR di meja -> /m/:qrToken -> /kunjungan/:token (pesan, pantau pesanan) */}
              <Route path="/m/:qrToken" element={<HalamanScanMeja />} />
              <Route path="/kunjungan/:token" element={<HalamanKunjungan />} />

              {/* Staf: wajib login + peran sesuai. Manager boleh membuka semua halaman staf (kontrak API) */}
              <Route element={<RuteStaf peranDiizinkan={["penerima_tamu", "manager"]} />}>
                <Route path="/penerima-tamu" element={<HalamanAntrean />} />
                <Route path="/penerima-tamu/meja" element={<HalamanMeja />} />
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
              <Route element={<RuteStaf peranDiizinkan={["kasir", "manager"]} />}>
                <Route path="/kasir" element={<HalamanKasir />} />
              </Route>
              <Route element={<RuteStaf peranDiizinkan={["manager"]} />}>
                <Route path="/manager" element={<HalamanSementara judul="Dashboard manager" />} />
                <Route path="/manager/qr-meja" element={<HalamanQrMeja />} />
                <Route path="/manager/survei" element={<HalamanSurvei />} />
              </Route>

              <Route path="*" element={<Navigate to="/login" replace />} />
            </Routes>
          </Suspense>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
