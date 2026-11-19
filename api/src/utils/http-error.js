/**
 * Error yang aman ditampilkan ke klien. Lempar dari service/controller,
 * error-handler akan mengubahnya menjadi respons JSON.
 */
export class HttpError extends Error {
  constructor(statusCode, message, details) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.details = details;
  }

  static badRequest(message = 'Permintaan tidak valid', details) {
    return new HttpError(400, message, details);
  }

  static unauthorized(message = 'Silakan login terlebih dahulu') {
    return new HttpError(401, message);
  }

  static forbidden(message = 'Anda tidak memiliki akses ke fitur ini') {
    return new HttpError(403, message);
  }

  static notFound(message = 'Data tidak ditemukan') {
    return new HttpError(404, message);
  }

  static conflict(message = 'Data bentrok dengan data yang sudah ada') {
    return new HttpError(409, message);
  }
}
