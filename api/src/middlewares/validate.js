import { HttpError } from '../utils/http-error.js';

/**
 * Validasi request dengan skema Joi.
 * Pemakaian: router.post('/x', validate({ body: schema }), handler)
 * Nilai hasil validasi (sudah di-trim/convert) menggantikan req.body / req.query / req.params.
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
    });

    if (error) {
      fieldErrors.push(
        ...error.details.map((d) => ({ field: d.path.join('.'), message: d.message.replace(/"/g, '') })),
      );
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
