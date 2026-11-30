import { query } from '../helpers/dbHelpers.js';
import { errorHttp } from '../helpers/validaciones.js';

export function rangoEstadisticas(params) {
    const date = (value) => {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
            throw errorHttp(400, 'Selecciona fechas válidas');
        const parsed = new Date(value + 'T00:00:00Z');
        if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value)
            throw errorHttp(400, 'Fecha inválida');
        return parsed.getTime();
    };
    const start = date(params.from),
        end = date(params.to) + 86400000;
    const duration = end - start;
    if (duration <= 0 || duration > 366 * 86400000) throw errorHttp(400, 'El período debe tener entre 1 y 366 días');
    const sqlDate = (value) => new Date(value).toISOString().slice(0, 19).replace('T', ' ');
    return { start: sqlDate(start), end: sqlDate(end), previous: sqlDate(start - duration) };
}

export async function estadisticas(req, res) {
    const { start, end, previous } = rangoEstadisticas(req.query);
    const totals = async (from, to) => {
        const [row] = await query(
            'SELECT COUNT(*) AS uploads, COALESCE(SUM(tamano_bytes), 0) AS bytes, COALESCE(SUM(es_version), 0) AS versions FROM estadisticas_cargas WHERE fecha >= ? AND fecha < ?',
            [from, to],
        );
        return { uploads: Number(row.uploads), bytes: Number(row.bytes), versions: Number(row.versions) };
    };
    const [current, prior, days, categories] = await Promise.all([
        totals(start, end),
        totals(previous, start),
        query(
            "SELECT DATE_FORMAT(fecha, '%Y-%m-%d') AS day, COUNT(*) AS uploads, SUM(tamano_bytes) AS bytes FROM estadisticas_cargas WHERE fecha >= ? AND fecha < ? GROUP BY DATE_FORMAT(fecha, '%Y-%m-%d') ORDER BY day",
            [start, end],
        ),
        query(
            "SELECT e.sid_categoria AS id, COALESCE(c.nombre, 'Categoría no disponible') AS name, COUNT(*) AS uploads, SUM(e.tamano_bytes) AS bytes FROM estadisticas_cargas e LEFT JOIN categorias c ON c.id_categoria = e.sid_categoria WHERE e.fecha >= ? AND e.fecha < ? GROUP BY e.sid_categoria, c.nombre ORDER BY uploads DESC, e.sid_categoria",
            [start, end],
        ),
    ]);
    const daily = new Map(days.map((row) => [row.day, row]));
    const series = [];
    for (
        let time = Date.parse(start.replace(' ', 'T') + 'Z');
        time < Date.parse(end.replace(' ', 'T') + 'Z');
        time += 86400000
    ) {
        const day = new Date(time).toISOString().slice(0, 10);
        series.push({ day, uploads: Number(daily.get(day)?.uploads ?? 0), bytes: Number(daily.get(day)?.bytes ?? 0) });
    }
    res.json({
        current,
        previous: prior,
        series,
        categories: categories.map((row) => ({ ...row, uploads: Number(row.uploads), bytes: Number(row.bytes) })),
    });
}
