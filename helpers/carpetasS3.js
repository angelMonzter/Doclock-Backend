import { query, update } from './dbHelpers.js';
import { errorHttp } from './validaciones.js';

//code mode S3: rutas visibles por nombre; la BD conserva cada referencia física.
export const segmentoCarpeta = (name) => {
    if (!name || /[\\/\u0000-\u001f]/.test(name) || ['.', '..', 'documentos'].includes(name.toLowerCase())) {
        throw errorHttp(400, 'El nombre de carpeta no admite barras, caracteres de control ni el nombre reservado documentos');
    }
    return name;
};

export const prefijoCarpeta = async (id, connection, visited = new Set()) => {
    if (!id) return 'documentos/';
    if (visited.has(id)) throw errorHttp(409, 'Jerarquía de carpetas inválida');
    visited.add(id);
    const [folder] = await query('SELECT * FROM carpetas WHERE id_carpeta = ? FOR UPDATE', [id], connection);
    if (!folder || !folder.activo) throw errorHttp(400, 'Carpeta no disponible');
    const parent = folder.sid_carpeta_padre
        ? await prefijoCarpeta(folder.sid_carpeta_padre, connection, visited) : '';
    const prefix = parent + segmentoCarpeta(folder.nombre) + '/';
    if (Buffer.byteLength(prefix, 'utf8') > 850) throw errorHttp(400, 'La ruta de carpetas es demasiado larga');
    return prefix;
};

export const moverVersiones = async (archivoId, prefix, connection, s3) => {
    const rows = await query('SELECT * FROM archivos_versiones WHERE sid_archivo = ? FOR UPDATE', [archivoId], connection);
    for (const row of rows) {
        const key = prefix + archivoId + '/' + row.nombre_s3;
        if (key === row.ruta_s3) continue;
        const version = await s3.copy(row.ruta_s3, key, row.s3_version_id);
        await update('archivos_versiones', { ruta_s3: key, s3_version_id: version }, 'id_version', row.id_version, connection);
    }
};

export const sincronizarCarpeta = async (id, connection, s3) => {
    const [folder] = await query('SELECT * FROM carpetas WHERE id_carpeta = ? FOR UPDATE', [id], connection);
    const prefix = await prefijoCarpeta(id, connection);
    if (folder.ruta_s3 === prefix) return;
    const version = folder.ruta_s3
        ? await s3.copy(folder.ruta_s3, prefix, folder.s3_version_id)
        : await s3.upload(prefix, Buffer.alloc(0), 'application/x-directory');
    await update('carpetas', { ruta_s3: prefix, s3_version_id: version }, 'id_carpeta', id, connection);
    const documents = await query('SELECT id_archivo FROM archivos WHERE sid_carpeta = ? AND en_purga = 0 FOR UPDATE', [id], connection);
    for (const doc of documents) await moverVersiones(doc.id_archivo, prefix, connection, s3);
    const children = await query('SELECT id_carpeta FROM carpetas WHERE sid_carpeta_padre = ? AND activo = 1 FOR UPDATE', [id], connection);
    for (const child of children) await sincronizarCarpeta(child.id_carpeta, connection, s3);
};
