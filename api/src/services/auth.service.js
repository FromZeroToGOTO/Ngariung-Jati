/**
 * Logika login staf (kontrak API kelompok A).
 *   - login(): cocokkan username + password. Peran tanpa MFA langsung mendapat tiket. Manager dan kasir mendapat
 *     tiket_mfa (10 menit) dan kode 6 digit dikirim ke email (kirimKodeMfa), lalu verifikasiMfa -> tiket akses
 *   - lupaPassword() / resetPassword(): tautan reset ke email manager/kasir
 *   - periksaToken(): tiket asli, belum kedaluwarsa, akun aktif, sudah lewat MFA kalau perlu, dibuat setelah
 *     password terakhir diganti
 *
 * Aturan (keputusan Juanda 9 Des 2026):
 *   - manager: kode setiap login, tiket berlaku 1 jam (setelah itu login + kode lagi)
 *   - kasir: kode sekali per shift; perangkat diingat 12 jam (login ulang di perangkat yang sama tanpa kode)
 *   - penerima tamu, waiters, dapur: tanpa email/MFA
 *   - login pertama manager/kasir: staf mengisi email sendiri; baru tersimpan setelah kode ke email itu benar
 */
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import { HttpError } from '../utils/http-error.js';
import { kirimEmail, samarkanEmail } from '../utils/email.js';

const ALGORITMA = 'HS256';
const PESAN_LOGIN_GAGAL = 'Username atau password salah';
const PESAN_KODE_SALAH = 'Kode tidak cocok. Periksa lagi kode di email';
const PESAN_TIKET_HABIS = 'Waktu memasukkan kode habis, silakan login lagi';

/** Peran yang wajib MFA, lama tiket aksesnya, dan berapa lama perangkat diingat (detik) */
export const ATURAN_MFA = {
  manager: { tiketDetik: 60 * 60, ingatPerangkatDetik: 0 },
  kasir: { tiketDetik: 12 * 60 * 60, ingatPerangkatDetik: 12 * 60 * 60 },
};
const TIKET_MFA_DETIK = 10 * 60;
const KODE_MFA_MENIT = 5;
const MAKS_PERCOBAAN_KODE = 5;
const RESET_PASSWORD_MENIT = 30;

// Hash palsu: dipakai saat username tidak ada, supaya waktu jawaban tetap sama dengan
// "password salah" (bcrypt tetap bekerja). Tanpa ini, username yang tidak ada bisa ditebak dari kecepatan jawaban.
const HASH_PALSU = bcrypt.hashSync('hash-palsu-untuk-menyamakan-waktu', 10);

/** Data user yang aman dikirim ke frontend (tanpa password_hash, email, aktif, dan kolom waktu) */
const userPublik = ({ id, nama, username, peran }) => ({ id, nama, username, peran });

/** Hash kode/token: HMAC dengan JWT_SECRET, jadi isi database saja tidak cukup untuk menebak kode 6 digit */
const hashKode = (teks) => crypto.createHmac('sha256', env.jwtSecret).update(teks).digest('hex');

const tandatangani = (isi, user, expiresIn) =>
  jwt.sign(isi, env.jwtSecret, { algorithm: ALGORITMA, subject: String(user.id), expiresIn });

/** Tiket akses. Peran ber-MFA membawa `mfa: true`; tiket tanpa itu ditolak periksaToken */
const buatTiketAkses = (user, expiresIn) => {
  const token = tandatangani({ peran: user.peran, ...(ATURAN_MFA[user.peran] && { mfa: true }) }, user, expiresIn);
  const { iat, exp } = jwt.decode(token);
  return { token, expires_in: exp - iat, user: userPublik(user) };
};

/** Kasir: token perangkat yang masih berlaku -> boleh lewat tanpa kode. Mengembalikan sisa detik, atau 0 */
const sisaPerangkatDiingat = async (user, tokenPerangkat) => {
  if (typeof tokenPerangkat !== 'string' || tokenPerangkat.length < 20 || tokenPerangkat.length > 200) return 0;
  const baris = await db('mfa_perangkat')
    .where({ user_id: user.id, token_hash: hashKode(tokenPerangkat) })
    .where('kedaluwarsa', '>', db.fn.now())
    .first('kedaluwarsa');
  return baris ? Math.floor((new Date(baris.kedaluwarsa).getTime() - Date.now()) / 1000) : 0;
};

/** Kode 6 digit baru ke email. Kode lama yang belum dipakai dibatalkan (hanya kode terbaru yang berlaku) */
const kirimKodeBaru = async (user, email) => {
  const kode = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  await db.transaction(async (trx) => {
    await trx('kode_email').where({ user_id: user.id, tujuan: 'mfa' }).whereNull('dipakai_pada').del();
    await trx('kode_email').insert({
      user_id: user.id,
      tujuan: 'mfa',
      kode_hash: hashKode(`${user.id}:${kode}`),
      email,
      kedaluwarsa: trx.raw(`now() + make_interval(mins => ?)`, [KODE_MFA_MENIT]),
    });
  });
  await kirimEmail({
    ke: email,
    judul: `${kode} adalah kode masuk Sumping.ai`,
    teks:
      `Halo ${user.nama},\n\nKode masuk Sumping.ai untuk akun ${user.username}: ${kode}\n` +
      `Kode berlaku ${KODE_MFA_MENIT} menit. Jangan berikan kode ini kepada siapa pun, termasuk yang mengaku staf.\n\n` +
      'Kalau kamu tidak sedang login, segera ganti password lewat "Lupa sandi?" di halaman login.',
  });
};

/**
 * Login staf. Melempar HttpError:
 *   401 jika username tidak ada ATAU password salah (pesan sengaja sama)
 *   403 jika password benar tetapi akun dinonaktifkan
 * Manager/kasir: { mfa: "perlu_kode", tiket_mfa, email (disamarkan), ... } dan kode langsung dikirim, atau
 * { mfa: "perlu_email", tiket_mfa, ... } kalau email belum ada (login pertama).
 */
/**
 * Cari akun dari kolom login: ID staf, atau email (hanya manager/kasir yang emailnya sudah terdaftar di login
 * pertama). Email tidak pernah dipakai untuk peran lain.
 */
const cariAkun = (idAtauEmail) =>
  idAtauEmail.includes('@')
    ? db('users').where({ email: idAtauEmail }).whereIn('peran', Object.keys(ATURAN_MFA)).first()
    : db('users').where({ username: idAtauEmail }).first();

export const login = async ({ username, password, perangkat_token: tokenPerangkat }) => {
  const user = await cariAkun(username);
  const cocok = await bcrypt.compare(password, user?.password_hash ?? HASH_PALSU);

  if (!user || !cocok) throw HttpError.unauthorized(PESAN_LOGIN_GAGAL);
  if (!user.aktif) throw HttpError.forbidden('Akun Anda dinonaktifkan, hubungi manager');

  const aturan = ATURAN_MFA[user.peran];
  if (!aturan) return buatTiketAkses(user, env.jwtExpiresIn);

  if (user.email && aturan.ingatPerangkatDetik > 0) {
    const sisa = await sisaPerangkatDiingat(user, tokenPerangkat);
    if (sisa > 60) return { ...buatTiketAkses(user, Math.min(sisa, aturan.tiketDetik)), mfa: 'perangkat_diingat' };
  }

  const dasar = { tiket_mfa: tandatangani({ tujuan: 'mfa' }, user, TIKET_MFA_DETIK), expires_in: TIKET_MFA_DETIK, user: userPublik(user) };
  if (!user.email) return { mfa: 'perlu_email', ...dasar };
  await kirimKodeBaru(user, user.email);
  return { mfa: 'perlu_kode', email: samarkanEmail(user.email), kode_berlaku_detik: KODE_MFA_MENIT * 60, ...dasar };
};

/** Isi tiket_mfa yang sah -> id user. 401 kalau palsu, kedaluwarsa, atau bukan tiket MFA */
export const bacaTiketMfa = (tiket) => {
  try {
    const isi = jwt.verify(tiket, env.jwtSecret, { algorithms: [ALGORITMA] });
    const id = Number(isi.sub);
    if (isi.tujuan !== 'mfa' || !Number.isSafeInteger(id) || id <= 0) throw new Error();
    return id;
  } catch {
    throw HttpError.unauthorized(PESAN_TIKET_HABIS);
  }
};

const bacaUserMfa = async (tiket) => {
  const user = await db('users').where({ id: bacaTiketMfa(tiket) }).first();
  if (!user || !user.aktif || !ATURAN_MFA[user.peran]) throw HttpError.unauthorized(PESAN_TIKET_HABIS);
  return user;
};

/**
 * POST /auth/mfa/send: kirim (ulang) kode. `email` hanya untuk login pertama (akun belum punya email);
 * email baru tersimpan setelah kodenya benar. Akun yang sudah punya email selalu memakai email tersimpan.
 */
export const kirimKodeMfa = async ({ tiket_mfa: tiket, email }) => {
  const user = await bacaUserMfa(tiket);
  let tujuan = user.email;
  if (!tujuan) {
    if (!email) throw HttpError.badRequest('Email wajib diisi');
    const dipakai = await db('users').where({ email }).whereNot({ id: user.id }).first('id');
    if (dipakai) throw HttpError.conflict('Email ini sudah dipakai akun lain');
    tujuan = email;
  } else if (email && email !== user.email) {
    throw HttpError.conflict('Akun ini sudah punya email. Minta manager mengganti emailnya');
  }
  await kirimKodeBaru(user, tujuan);
  return { email: samarkanEmail(tujuan), kode_berlaku_detik: KODE_MFA_MENIT * 60 };
};

/**
 * POST /auth/mfa/verify: kode 6 digit dari email -> tiket akses. Hanya kode terbaru yang berlaku, 5 menit,
 * maksimal 5 kali salah (setelah itu minta kode baru). Login pertama: email disimpan di sini.
 * Kasir: token perangkat 12 jam ikut dikirim (disimpan browser, dikirim lagi saat login).
 */
export const verifikasiMfa = async ({ tiket_mfa: tiket, kode }) => {
  const id = bacaTiketMfa(tiket);
  const kodeBersih = String(kode).replace(/\s/g, '');

  const hasil = await db.transaction(async (trx) => {
    const user = await trx('users').where({ id }).forUpdate().first();
    if (!user || !user.aktif || !ATURAN_MFA[user.peran]) return { galat: HttpError.unauthorized(PESAN_TIKET_HABIS) };

    const baris = await trx('kode_email')
      .where({ user_id: id, tujuan: 'mfa' })
      .whereNull('dipakai_pada')
      .orderBy('id', 'desc')
      .forUpdate()
      .first();
    if (!baris || new Date(baris.kedaluwarsa) <= new Date() || baris.percobaan >= MAKS_PERCOBAAN_KODE) {
      return { galat: HttpError.unauthorized('Kode sudah tidak berlaku. Tekan "Kirim ulang kode"') };
    }
    const benar = /^\d{6}$/.test(kodeBersih) &&
      crypto.timingSafeEqual(Buffer.from(baris.kode_hash), Buffer.from(hashKode(`${id}:${kodeBersih}`)));
    if (!benar) {
      // Percobaan salah tetap tercatat (transaksi tidak dibatalkan): galat dilempar setelah commit
      await trx('kode_email').where({ id: baris.id }).increment('percobaan', 1);
      const sisa = MAKS_PERCOBAAN_KODE - baris.percobaan - 1;
      return { galat: HttpError.unauthorized(sisa > 0 ? `${PESAN_KODE_SALAH} (sisa ${sisa} kali)` : 'Kode salah 5 kali. Tekan "Kirim ulang kode"') };
    }

    await trx('kode_email').where({ id: baris.id }).update({ dipakai_pada: trx.fn.now() });
    if (user.email !== baris.email) {
      const dipakai = await trx('users').where({ email: baris.email }).whereNot({ id }).first('id');
      if (dipakai) return { galat: HttpError.conflict('Email ini sudah dipakai akun lain') };
      await trx('users').where({ id }).update({ email: baris.email });
    }

    const aturan = ATURAN_MFA[user.peran];
    let tokenPerangkat = null;
    if (aturan.ingatPerangkatDetik > 0) {
      tokenPerangkat = crypto.randomBytes(32).toString('base64url');
      await trx('mfa_perangkat').where({ user_id: id }).where('kedaluwarsa', '<=', trx.fn.now()).del();
      await trx('mfa_perangkat').insert({
        user_id: id,
        token_hash: hashKode(tokenPerangkat),
        kedaluwarsa: trx.raw(`now() + make_interval(secs => ?)`, [aturan.ingatPerangkatDetik]),
      });
    }
    return { user, aturan, tokenPerangkat };
  });
  if (hasil.galat) throw hasil.galat;

  return {
    ...buatTiketAkses(hasil.user, hasil.aturan.tiketDetik),
    ...(hasil.tokenPerangkat && { perangkat_token: hasil.tokenPerangkat, perangkat_expires_in: hasil.aturan.ingatPerangkatDetik }),
  };
};

// ------------------------------------------------------------------ lupa password

/**
 * POST /auth/password/forgot: tautan reset ke email manager/kasir. Jawaban SELALU sama (username ada atau tidak,
 * punya email atau tidak), dan email dikirim tanpa ditunggu, supaya tidak bisa dipakai menebak akun.
 * Peran lain (tanpa email) tetap minta manager mengganti passwordnya.
 */
export const lupaPassword = async ({ username }) => {
  const user = await cariAkun(username);
  if (user?.aktif && ATURAN_MFA[user.peran] && user.email) {
    const token = crypto.randomBytes(32).toString('base64url');
    await db.transaction(async (trx) => {
      await trx('kode_email').where({ user_id: user.id, tujuan: 'reset_password' }).whereNull('dipakai_pada').del();
      await trx('kode_email').insert({
        user_id: user.id,
        tujuan: 'reset_password',
        kode_hash: hashKode(token),
        email: user.email,
        kedaluwarsa: trx.raw(`now() + make_interval(mins => ?)`, [RESET_PASSWORD_MENIT]),
      });
    });
    const tautan = `${env.webPublicUrl}/reset-password?token=${token}`;
    kirimEmail({
      ke: user.email,
      judul: 'Atur ulang password Sumping.ai',
      teks:
        `Halo ${user.nama},\n\nAda permintaan mengatur ulang password akun ${user.username}. Buka tautan ini ` +
        `(berlaku ${RESET_PASSWORD_MENIT} menit, sekali pakai):\n${tautan}\n\n` +
        'Kalau kamu tidak memintanya, abaikan email ini. Password lama tetap berlaku.',
    }).catch(() => {}); // galat sudah dicatat kirimEmail
  }
  return {
    pesan: 'Kalau akun ini manager atau kasir dengan email terdaftar, tautan reset sudah dikirim. Periksa email (juga folder spam).',
  };
};

/**
 * POST /auth/password/reset: token dari tautan email + password baru. Semua sesi lama berakhir
 * (password_diubah_pada) dan perangkat kasir yang diingat dilupakan.
 */
export const resetPassword = async ({ token, password }) => {
  const hash = await bcrypt.hash(password, 10);
  const user = await db.transaction(async (trx) => {
    const baris = await trx('kode_email')
      .where({ tujuan: 'reset_password', kode_hash: hashKode(token) })
      .whereNull('dipakai_pada')
      .where('kedaluwarsa', '>', trx.fn.now())
      .forUpdate()
      .first();
    if (!baris) throw HttpError.badRequest('Tautan reset tidak berlaku lagi. Minta tautan baru dari halaman login');
    await trx('kode_email').where({ id: baris.id }).update({ dipakai_pada: trx.fn.now() });
    await trx('mfa_perangkat').where({ user_id: baris.user_id }).del();
    const [u] = await trx('users')
      .where({ id: baris.user_id })
      .update({ password_hash: hash, password_diubah_pada: trx.fn.now() })
      .returning(['id', 'username']);
    return u;
  });
  return { username: user.username, pesan: 'Password sudah diganti. Silakan login dengan password baru' };
};

/**
 * POST /auth/mfa/reset/:id (manager): ganti email kasir (mis. kasir baru). Email dan perangkat yang diingat dihapus;
 * login berikutnya akun itu mengisi email baru.
 */
export const resetMfa = async (idUser, pelaku) => {
  if (Number(idUser) === Number(pelaku.id)) throw HttpError.conflict('Email akun sendiri tidak bisa direset dari sini');
  return db.transaction(async (trx) => {
    const user = await trx('users').where({ id: idUser }).forUpdate().first();
    if (!user) throw HttpError.notFound('Akun tidak ditemukan');
    if (!ATURAN_MFA[user.peran]) throw HttpError.conflict('Peran ini tidak memakai email');
    await trx('mfa_perangkat').where({ user_id: idUser }).del();
    await trx('kode_email').where({ user_id: idUser }).whereNull('dipakai_pada').del();
    await trx('users').where({ id: idUser }).update({ email: null });
    return { id: user.id, username: user.username, email: null };
  });
};

/** POST /auth/logout-device (kasir): lupakan perangkat ini (selesai shift / laptop dipinjam orang lain) */
export const lupakanPerangkat = async (idUser, tokenPerangkat) => {
  const n = await db('mfa_perangkat').where({ user_id: idUser, token_hash: hashKode(tokenPerangkat) }).del();
  return { dilupakan: n > 0 };
};

/**
 * Periksa tiket dari header Authorization. Mengembalikan data user terbaru dari database,
 * jadi akun yang baru dinonaktifkan (atau perannya diubah manager) langsung berlaku.
 * Melempar HttpError 401 kalau tiket palsu, kedaluwarsa, tiket MFA sementara, akunnya tidak aktif lagi,
 * peran ber-MFA (manager/kasir, menurut database) tanpa tanda `mfa`, atau dibuat sebelum password diganti.
 */
export const periksaToken = async (token) => {
  let isi;
  try {
    isi = jwt.verify(token, env.jwtSecret, { algorithms: [ALGORITMA] });
  } catch {
    throw HttpError.unauthorized();
  }
  // Tiket dari login selalu punya exp. Tiket tanpa exp berlaku selamanya, jadi ditolak
  // (sama seperti sambungan Socket.IO di realtime/socket.js)
  if (typeof isi.exp !== 'number') throw HttpError.unauthorized();
  if (isi.tujuan !== undefined) throw HttpError.unauthorized(); // tiket_mfa bukan tiket akses

  const id = Number(isi.sub);
  if (!Number.isSafeInteger(id) || id <= 0) throw HttpError.unauthorized();

  const user = await db('users').where({ id }).first();
  if (!user || !user.aktif) throw HttpError.unauthorized();
  // Peran dibaca dari database: waiters yang dinaikkan jadi manager harus login ulang lewat MFA
  if (ATURAN_MFA[user.peran] && isi.mfa !== true) throw HttpError.unauthorized();
  // Password diganti (reset lewat email): tiket yang dibuat sebelumnya tidak berlaku lagi
  if (user.password_diubah_pada && isi.iat < Math.floor(new Date(user.password_diubah_pada).getTime() / 1000)) {
    throw HttpError.unauthorized();
  }

  return userPublik(user);
};
