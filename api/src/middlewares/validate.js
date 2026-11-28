import { HttpError } from '../utils/http-error.js';
import { PESAN_JOI } from '../utils/pesan-joi.js';

/**
 * Validasi request dengan skema Joi.
 * Pemakaian: router.post('/x', validate({ body: schema }), handler)
 * Nilai hasil validasi (sudah di-trim/convert) menggantikan req.body / req.query / req.params.
 * Pesan error per field berbahasa Indonesia, contoh: "jumlah_orang maksimal 30".
 */
export const validate = (schemas) => (req, _res, next) => {
  const fieldErrors = [];

  for (const part of ['params', 'query', 'body']) {
    const schema = schemas[part];
    if (!schema) continue;

    const { value, error } = schema.validate(req[part] ?? {}, {
      abortEarly: false,
      stripUnknown: true,
      convert: true,
      messages: PESAN_JOI,
      errors: { wrap: { label: false } },
    });

    if (error) {
      // Kesalahan pada seluruh isi (mis. "minimal satu kolom") tidak punya path -> pakai nama bagiannya (body/query)
      fieldErrors.push(...error.details.map((d) => ({ field: d.path.join('.') || part, message: d.message })));
    } else if (part === 'query') {
      // Express 5: req.query adalah getter, jadi simpan hasilnya terpisah
      req.validatedQuery = value;
    } else {
      req[part] = value;
    }
  }

  if (fieldErrors.length > 0) {
    return next(HttpError.badRequest('Input tidak valid', fieldErrors));
  }
  return next();
};
