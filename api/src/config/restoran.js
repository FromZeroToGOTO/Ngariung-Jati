/**
 * Info tetap restoran yang aman untuk publik (kontrak API GET /public/info).
 * Jam buka dan nomor WhatsApp TIDAK di sini: keduanya ada di tabel settings dan bisa diubah manager.
 * Sumber: docs/kontrak-api.md bagian K dan ml/assistant/data/restaurant_info.md (fasilitas yang sudah dikonfirmasi).
 */
export const INFO_RESTORAN = Object.freeze({
  nama: 'Warung Pengkolan Jati Cabang 2',
  alamat: 'Sawah Pojok, Naluk, Cimalaka, Sumedang',
  fasilitas: Object.freeze(['Parkir', 'Mushola', 'Toilet', 'Baby chair']),
});
