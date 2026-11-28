import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import { ToastProvider } from "./context/ToastContext";
import RuteStaf from "./components/RuteStaf";
import HalamanAntrean from "./pages/HalamanAntrean";
import HalamanDaftarAntrean from "./pages/HalamanDaftarAntrean";
import HalamanLogin from "./pages/HalamanLogin";
import HalamanDapur from "./pages/HalamanDapur";
import HalamanKunjungan from "./pages/HalamanKunjungan";
import HalamanMeja from "./pages/HalamanMeja";
import HalamanMenu from "./pages/HalamanMenu";
import HalamanMenuHabis from "./pages/HalamanMenuHabis";
import HalamanQrMeja from "./pages/HalamanQrMeja";
import HalamanScanMeja from "./pages/HalamanScanMeja";
import HalamanSementara from "./pages/HalamanSementara";
import HalamanStatusAntrean from "./pages/HalamanStatusAntrean";

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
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
            <Route element={<RuteStaf peranDiizinkan={["waiters"]} />}>
              <Route path="/waiters" element={<HalamanSementara judul="Pencatatan pesanan" />} />
            </Route>
            <Route element={<RuteStaf peranDiizinkan={["dapur", "manager"]} />}>
              <Route path="/dapur" element={<HalamanDapur />} />
            </Route>
            <Route element={<RuteStaf peranDiizinkan={["waiters", "dapur", "manager"]} />}>
              <Route path="/menu-habis" element={<HalamanMenuHabis />} />
            </Route>
            <Route element={<RuteStaf peranDiizinkan={["kasir"]} />}>
              <Route path="/kasir" element={<HalamanSementara judul="Tagihan" />} />
            </Route>
            <Route element={<RuteStaf peranDiizinkan={["manager"]} />}>
              <Route path="/manager" element={<HalamanSementara judul="Dashboard manager" />} />
              <Route path="/manager/qr-meja" element={<HalamanQrMeja />} />
            </Route>

            <Route path="*" element={<Navigate to="/login" replace />} />
          </Routes>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
