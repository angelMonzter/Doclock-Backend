import { query } from './dbHelpers.js';
import { errorHttp, validarId } from './validaciones.js';

// El bloqueo global serializa cambios de árbol y reservas de almacenamiento.
export const configuracionArchivos = async (connection, lock = false) => {
    const [config] = await query(
        "SELECT * FROM configuracion_archivos WHERE ambito = 'global'" + (lock ? ' FOR UPDATE' : ''),
        [], connection,
    );
    if (!config) throw errorHttp(409, 'Primero configura los ajustes globales de archivos');
    return config;
};

export const carpetaActiva = async (id, connection) => {
    if (id === null) return null;
    validarId(id);
    const [row] = await query('SELECT * FROM carpetas WHERE id_carpeta = ? AND activo = 1 FOR UPDATE', [id], connection);
    if (!row) throw errorHttp(400, 'La carpeta no existe o está en papelera');
    return row;
};

export const categoriaActiva = async (id, connection) => {
    validarId(id);
    const [row] = await query('SELECT id_categoria FROM categorias WHERE id_categoria = ? AND activo = 1 FOR UPDATE', [id], connection);
    if (!row) throw errorHttp(400, 'La categoría no existe o está inactiva');
    return row;
};

export const archivoPorId = async (id, connection, activo = 1) => {
    validarId(id);
    const [row] = await query('SELECT * FROM archivos WHERE id_archivo = ? FOR UPDATE', [id], connection);
    if (!row || row.en_purga || row.activo !== activo) throw errorHttp(404, activo ? 'Archivo no encontrado' : 'Archivo no encontrado en papelera');
    return row;
};
