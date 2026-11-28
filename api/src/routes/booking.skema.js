/** Skema Joi yang dipakai bersama route booking publik dan staf */
import Joi from 'joi';
import { rapikanNomorHp } from '../utils/nomor-hp.js';

export const skemaTanggal = Joi.string()
  .pattern(/^\d{4}-\d{2}-\d{2}$/)
  .custom((nilai, helpers) => (Number.isNaN(Date.parse(`${nilai}T00:00:00Z`)) ? helpers.error('any.invalid') : nilai))
  .messages({ 'string.pattern.base': 'tanggal harus berformat YYYY-MM-DD', 'any.invalid': 'tanggal tidak valid' });

export const skemaBooking = Joi.object({
  nama: Joi.string().trim().min(2).max(100).required(),
  // Boleh 0812..., +62812..., 62812... (spasi/strip dibuang). Hasilnya selalu 62...
  no_hp: Joi.alternatives()
    .try(Joi.string().trim().max(30), Joi.number().integer())
    .required()
    .custom((nilai, helpers) => rapikanNomorHp(nilai) ?? helpers.error('any.invalid'))
    .messages({ 'any.invalid': 'no_hp tidak valid, contoh 081234567890', 'alternatives.types': 'no_hp harus berupa teks' }),
  jumlah_orang: Joi.number().integer().min(1).max(30).required(),
  tanggal: skemaTanggal.required(),
  jam: Joi.string()
    .pattern(/^([01]\d|2[0-3]):[0-5]\d$/)
    .required()
    .messages({ 'string.pattern.base': 'jam harus berformat HH:MM' }),
  catatan: Joi.string().trim().max(200).allow('', null),
});
