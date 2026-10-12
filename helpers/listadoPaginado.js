import { query } from './dbHelpers.js';
import { errorHttp, paginacion, texto } from './validaciones.js';

export async function paginaSQL(req, source, where, values, orderBy) {
    const { limit, offset } = paginacion(req);
    const [count] = await query('SELECT COUNT(*) AS total FROM ' + source + where, values);
    const total = Number(count.total);
    const effectiveOffset = Math.min(offset, Math.max(0, Math.ceil(total / limit) - 1) * limit);
    const items = await query('SELECT * FROM ' + source + where + ' ORDER BY ' + orderBy + ' LIMIT ? OFFSET ?', [...values, limit, effectiveOffset]);
    return { items, total, limit, offset: effectiveOffset };
}

// Las tablas y columnas proceden exclusivamente de los controladores.
export async function listadoPaginado(req, { table, idField, searchFields }) {
    const conditions = [];
    const values = [];
    if (req.query.search) {
        const search = texto(req.query.search, 'search', 200);
        conditions.push('(' + searchFields.map((field) => 'LOCATE(LOWER(?), LOWER(' + field + ')) > 0').join(' OR ') + ')');
        values.push(...searchFields.map(() => search));
    }
    if (req.query.status && req.query.status !== 'all') {
        if (!['active', 'inactive'].includes(req.query.status)) throw errorHttp(400, 'Estado inválido');
        conditions.push('activo = ?');
        values.push(req.query.status === 'active' ? 1 : 0);
    }
    const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
    return paginaSQL(req, table, where, values, 'fecha_creacion DESC, ' + idField + ' ASC');
}
