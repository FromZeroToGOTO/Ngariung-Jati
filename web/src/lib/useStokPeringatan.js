import { useCallback, useState } from "react";
import { useToast } from "../context/ToastContext";
import { api } from "./api";
import { namaUkuran } from "./stok";
import { useMuatOtomatis, useSoketStaf } from "./useSoketStaf";

/**
 * Peringatan stok di semua halaman staf (dipakai KerangkaStaf, 1 Des):
 *   - mengembalikan jumlah ukuran menu yang kritis (<= 5) atau habis, untuk angka merah di menu samping "Stok";
 *     diambil dari GET /stock dan diperbarui lewat stok:berubah
 *   - stok:peringatan (backend hanya mengirimnya ke dapur dan manager) -> notifikasi saat stok menyentuh 5 / habis
 */
export function useStokPeringatan() {
  const { tampilkan } = useToast();
  const [jumlah, setJumlah] = useState(0);

  const muat = useCallback(async () => {
    try {
      const { data } = await api.get("/stock");
      setJumlah(data.data.ringkasan.kritis + data.data.ringkasan.habis);
    } catch {
      /* angka peringatan hanya pelengkap; halaman tetap jalan */
    }
  }, []);

  const muatSebentarLagi = useMuatOtomatis(muat, 120_000);
  useSoketStaf(
    {
      "stok:berubah": muatSebentarLagi,
      "stok:peringatan": (isi) =>
        tampilkan(
          isi.peringatan === "habis"
            ? `Stok ${namaUkuran(isi)} habis, menu ini tidak bisa dipesan`
            : `Stok ${namaUkuran(isi)} tinggal ${isi.stok} porsi`,
          isi.peringatan === "habis" ? "galat" : "info",
        ),
    },
    () => void muat(),
  );
  return jumlah;
}
