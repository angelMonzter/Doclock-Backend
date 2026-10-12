//code mode control: orden estable para la paginación del historial.
import { find, findOne, query } from '../helpers/dbHelpers.js';
import { errorHttp, paginacion, texto, validarId } from '../helpers/validaciones.js';
import { paginaSQL } from '../helpers/listadoPaginado.js';

export const listar = async (req, res) => {
    if (req.query.paginated === '1') return listarPagina(req, res);
    const where = {};
    if (req.query.entidad !== undefined) where.entidad = texto(req.query.entidad, 'entidad', 50);
    if (req.query.sid_entidad !== undefined) where.sid_entidad = validarId(req.query.sid_entidad);
    if (req.query.sid_usuario !== undefined) where.sid_usuario = validarId(req.query.sid_usuario);
    res.json(await find('vista_historial', { ...paginacion(req), where, orderBy: 'fecha_evento DESC, id_historial ASC' }));
};

const listarPagina = async (req, res) => {
    paginacion(req);
    const conditions = [];
    const values = [];
    for (const field of ['entidad', 'accion']) {
        if (req.query[field]) {
            conditions.push(field + ' = ?');
            values.push(texto(req.query[field], field, 50));
        }
    }
    if (req.query.search) {
        const search = texto(req.query.search, 'search', 200);
        conditions.push('(LOCATE(LOWER(?), LOWER(descripcion)) > 0 OR LOCATE(LOWER(?), LOWER(usuario)) > 0)');
        values.push(search, search);
    }
    const dates = {};
    for (const field of ['from', 'to']) {
        if (req.query[field]) {
            const raw = req.query[field];
            if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(raw) || !Number.isFinite(Date.parse(raw))) {
                throw errorHttp(400, 'Fecha de filtro inválida');
            }
            dates[field] = raw;
            conditions.push('fecha_evento ' + (field === 'from' ? '>=' : '<') + ' ?');
            values.push(new Date(raw).toISOString().replace('T', ' ').replace('Z', ''));
        }
    }
    if (dates.from && dates.to && dates.from >= dates.to) throw errorHttp(400, 'Rango de fechas inválido');
    const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
    const page = await paginaSQL(req, 'vista_historial', where, values, 'fecha_evento DESC, id_historial ASC');
    const options = await query('SELECT DISTINCT entidad, accion FROM vista_historial ORDER BY entidad, accion');
    res.json({
        ...page,
        entities: [...new Set(options.map((row) => row.entidad))],
        actions: [...new Set(options.map((row) => row.accion))],
    });
};

export const obtener = async (req, res) => {
    const row = await findOne('vista_historial', 'id_historial', validarId(req.params.id));
    if (!row) throw errorHttp(404, 'Evento no encontrado');
    res.json(row);
};
