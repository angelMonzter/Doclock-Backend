import { errorHttp } from './validaciones.js';

export const GB = 1_000_000_000;
export const PART_BYTES = 100 * 1024 * 1024;

export function limiteArchivo(config, user = {}) {
    const server = Number(process.env.UPLOAD_MAX_BYTES || 52428800);
    if (!Number.isSafeInteger(server) || server < 1) throw new Error('UPLOAD_MAX_BYTES no válido');
    return Math.min(Number(config.tamano_maximo_bytes), server, Number(user.maximo_archivo_bytes) || Infinity);
}

export function validarLimiteRol(value) {
    if (value === null || value === '') return null;
    const bytes = Number(value);
    if (![100_000_000, GB, 2 * GB, 3 * GB].includes(bytes)) throw errorHttp(400, 'Selecciona 100 MB, 1, 2 o 3 GB por archivo');
    return bytes;
}
