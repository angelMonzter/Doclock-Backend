import { resolve, join } from 'node:path';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { query, update } from './dbHelpers.js';
import { errorHttp } from './validaciones.js';

export function idCarga(value) {
    if (
        typeof value !== 'string' ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)
    )
        throw errorHttp(400, 'Identificador de carga inválido');
    return value;
}
export const cargaRoot = () => resolve(process.env.UPLOAD_STAGING_DIR || './var/cargas');
export const cargaDirectory = (id) => join(cargaRoot(), idCarga(id));
export const jsonValue = (value) => (typeof value === 'string' ? JSON.parse(value) : value);
export const expirationTime = (value) =>
    value instanceof Date ? value.getTime() : Date.parse(String(value).replace(' ', 'T') + 'Z');

export async function obtenerCarga(id, user, connection, lock = false) {
    const [row] = await query(
        'SELECT * FROM cargas_reanudables WHERE id_carga = ? AND sid_usuario = ?' + (lock ? ' FOR UPDATE' : ''),
        [idCarga(id), user],
        connection,
    );
    if (!row) throw errorHttp(404, 'Carga no encontrada');
    if (expirationTime(row.expira) <= Date.now())
        throw errorHttp(410, 'La carga expiró; vuelve a seleccionar los archivos');
    return { ...row, metadata: jsonValue(row.metadata), resultado: jsonValue(row.resultado) };
}

export async function partesRecibidas(row) {
    const directory = cargaDirectory(row.id_carga);
    await mkdir(directory, { recursive: true });
    const names = new Set(await readdir(directory));
    return row.metadata.files.map((file, index) =>
        file.hashes.map((hash, part) => names.has(`${index}-${part}-${hash}.part`)),
    );
}

export async function completarRegistro(req, ids, connection) {
    if (req.uploadSessionId)
        await update(
            'cargas_reanudables',
            { resultado: JSON.stringify(ids) },
            'id_carga',
            req.uploadSessionId,
            connection,
        );
}

export async function resultadoAnterior(req, connection) {
    if (!req.uploadSessionId) return null;
    return (await obtenerCarga(req.uploadSessionId, req.user.id_usuario, connection, true)).resultado;
}

export async function limpiarCarga(id) {
    // Solo directorios UUID dentro de la raíz configurada; nunca rutas proporcionadas por el cliente.
    await rm(cargaDirectory(id), { recursive: true, force: true });
}
