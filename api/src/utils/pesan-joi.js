/**
 * Pesan validasi Joi dalam bahasa Indonesia (kontrak API: semua `message` berbahasa Indonesia
 * dan boleh langsung ditampilkan ke pengguna). {#label} = nama field, {#limit} = batasnya.
 * Kode yang tidak ada di daftar ini memakai pesan bawaan Joi.
 */
export const PESAN_JOI = {
  'any.required': '{#label} wajib diisi',
  'any.only': '{#label} harus salah satu dari: {#valids}',
  'any.invalid': '{#label} tidak valid',
  'any.unknown': '{#label} tidak boleh diisi',
  'string.base': '{#label} harus berupa teks',
  'string.empty': '{#label} tidak boleh kosong',
  'string.min': '{#label} minimal {#limit} karakter',
  'string.max': '{#label} maksimal {#limit} karakter',
  'string.length': '{#label} harus {#limit} karakter',
  'string.pattern.base': 'Format {#label} tidak valid',
  'string.isoDate': '{#label} harus berupa tanggal yang valid',
  'number.base': '{#label} harus berupa angka',
  'number.integer': '{#label} harus bilangan bulat',
  'number.min': '{#label} minimal {#limit}',
  'number.max': '{#label} maksimal {#limit}',
  'number.positive': '{#label} harus lebih dari 0',
  'boolean.base': '{#label} harus bernilai true atau false',
  'date.base': '{#label} harus berupa tanggal yang valid',
  'array.base': '{#label} harus berupa daftar',
  'array.min': '{#label} minimal berisi {#limit} item',
  'array.max': '{#label} maksimal berisi {#limit} item',
  'object.base': '{#label} harus berupa objek',
  'object.min': '{#label} minimal berisi {#limit} field',
  'object.unknown': '{#label} tidak dikenali',
};
