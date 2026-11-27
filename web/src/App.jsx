import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import RuteStaf from "./components/RuteStaf";
import HalamanLogin from "./pages/HalamanLogin";
import HalamanSementara from "./pages/HalamanSementara";

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          {/* Publik */}
          <Route path="/login" element={<HalamanLogin />} />
          {/* Halaman pelanggan (menu QR, waiting list) nanti ditaruh di sini, di luar RuteStaf */}

          {/* Staf: wajib login + peran sesuai */}
          <Route element={<RuteStaf peranDiizinkan={["penerima_tamu"]} />}>
            <Route
              path="/penerima-tamu"
              element={<HalamanSementara judul="Dashboard Antrean & Meja" />}
            />
          </Route>
          <Route element={<RuteStaf peranDiizinkan={["waiters"]} />}>
            <Route
              path="/waiters"
              element={<HalamanSementara judul="Pencatatan Pesanan" />}
            />
          </Route>
          <Route element={<RuteStaf peranDiizinkan={["dapur"]} />}>
            <Route
              path="/dapur"
              element={<HalamanSementara judul="Kitchen Display" />}
            />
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
