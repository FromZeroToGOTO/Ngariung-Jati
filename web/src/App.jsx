import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import RuteStaf from "./components/RuteStaf";
import HalamanAntrean from "./pages/HalamanAntrean";
import HalamanBooking from "./pages/HalamanBooking";
import HalamanBookingStaf from "./pages/HalamanBookingStaf";
import HalamanDaftarAntrean from "./pages/HalamanDaftarAntrean";
import HalamanKetersediaanMenu from "./pages/HalamanKetersediaanMenu";
import HalamanLogin from "./pages/HalamanLogin";
import HalamanMeja from "./pages/HalamanMeja";
import HalamanMenu from "./pages/HalamanMenu";
import HalamanSementara from "./pages/HalamanSementara";
import HalamanStatusAntrean from "./pages/HalamanStatusAntrean";
import HalamanStatusBooking from "./pages/HalamanStatusBooking";

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          {/* Publik */}
          <Route path="/login" element={<HalamanLogin />} />

          {/* Pelanggan (tanpa login), di luar RuteStaf. QR di pintu masuk -> /antrean */}
          <Route path="/antrean" element={<HalamanDaftarAntrean />} />
          <Route path="/antrean/:token" element={<HalamanStatusAntrean />} />
          <Route path="/booking" element={<HalamanBooking />} />
          <Route path="/menu" element={<HalamanMenu />} />
          <Route path="/booking/:token" element={<HalamanStatusBooking />} />

          {/* Staf: wajib login + peran sesuai */}
          <Route element={<RuteStaf peranDiizinkan={["penerima_tamu"]} />}>
            <Route path="/penerima-tamu" element={<HalamanAntrean />} />
            <Route path="/penerima-tamu/meja" element={<HalamanMeja />} />
            <Route path="/penerima-tamu/booking" element={<HalamanBookingStaf />} />
          </Route>
          <Route element={<RuteStaf peranDiizinkan={["waiters"]} />}>
            <Route
              path="/waiters"
              element={<HalamanSementara judul="Pencatatan Pesanan" />}
            />
            <Route path="/waiters/menu" element={<HalamanKetersediaanMenu />} />
          </Route>
          <Route element={<RuteStaf peranDiizinkan={["dapur"]} />}>
            <Route
              path="/dapur"
              element={<HalamanSementara judul="Kitchen Display" />}
            />
            <Route path="/dapur/menu" element={<HalamanKetersediaanMenu />} />
          </Route>
          <Route element={<RuteStaf peranDiizinkan={["kasir"]} />}>
            <Route
              path="/kasir"
              element={<HalamanSementara judul="Tagihan" />}
            />
          </Route>
          <Route element={<RuteStaf peranDiizinkan={["manager"]} />}>
            <Route
              path="/manager"
              element={<HalamanSementara judul="Dashboard Manager" />}
            />
          </Route>

          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
