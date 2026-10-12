export const errorHttp = (status, msg) => Object.assign(new Error(msg), { status });

export const texto = (value, field, max) => {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
        throw errorHttp(400, field + ' es obligatorio y admite hasta ' + max + ' caracteres');
    }
    if (/[\u{10000}-\u{10FFFF}]/u.test(value)) throw errorHttp(400, field + ' contiene caracteres no admitidos por utf8');
    return value.trim();
};

export const validarId = (value) => {
    if (typeof value !== 'string' || !/^[a-zA-Z0-9]{10}$/.test(value)) {
        throw errorHttp(400, 'El identificador debe contener 10 caracteres alfanuméricos');
    }
    return value;
};

export const validarCorreo = (value) => {
    const correo = texto(value, 'correo', 255);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) throw errorHttp(400, 'Correo no válido');
    return correo;
};

export const validarPassword = (value) => {
    if (typeof value !== 'string' || value.length < 8 || Buffer.byteLength(value) > 72) {
        throw errorHttp(400, 'La contraseña debe tener al menos 8 caracteres y hasta 72 bytes');
    }
    return value;
};

export const validarActivo = (value) => {
    if (![0, 1, false, true].includes(value)) throw errorHttp(400, 'El valor debe ser 0 o 1');
    return Number(value);
};

export const validarCampos = (body, fields) => {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw errorHttp(400, 'Envía un objeto JSON');
    if (Object.keys(body).some((key) => !fields.includes(key))) throw errorHttp(400, 'La petición contiene campos no permitidos');
};

export const paginacion = (req) => {
    const limit = Number(req.query.limit ?? 50);
    const offset = Number(req.query.offset ?? 0);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) {
        throw errorHttp(400, 'limit debe estar entre 1 y 100; offset debe ser un entero no negativo');
    }
    return { limit, offset };
};

export const opcional = (value, field, max) => value == null || value === '' ? null : texto(value, field, max);

export const color = (value) => {
    if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw errorHttp(400, 'Color hexadecimal no válido');
    return value;
};

export const opcion = (value, options) => {
    if (!options.includes(value)) throw errorHttp(400, 'Valor no permitido');
    return value;
};

export const entero = (value, min, max = Number.MAX_SAFE_INTEGER) => {
    if (!Number.isSafeInteger(value) || value < min || value > max) throw errorHttp(400, 'Valor numérico fuera del rango permitido');
    return value;
};
