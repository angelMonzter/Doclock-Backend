import { randomUUID } from 'node:crypto';
import { query, transaction, insert, update } from '../helpers/dbHelpers.js';
import { configuracionArchivos } from '../helpers/documentos.js';
import { planPapelera, clavePapelera } from '../helpers/planPapelera.js';
import { errorHttp, validarCampos } from '../helpers/validaciones.js';
import { ejecutarPapelera } from '../helpers/ejecutarPapelera.js';

export const json = (value) =>
    typeof value === 'string' ? JSON.parse(value) : value;
export async function plan(connection, selection = null) {
    const folders = await query(
        'SELECT c.*, u.nombre AS deletedBy FROM carpetas c LEFT JOIN usuarios u ON u.id_usuario = c.sid_usuario_eliminacion ORDER BY c.id_carpeta',
        [],
        connection,
    );
    const files = await query(
        'SELECT a.*, u.nombre AS deletedBy, COALESCE(v.bytes, 0) AS bytes, COALESCE(v.versions, 0) AS versions FROM archivos a LEFT JOIN usuarios u ON u.id_usuario = a.sid_usuario_eliminacion LEFT JOIN (SELECT sid_archivo, SUM(tamano_bytes) AS bytes, COUNT(*) AS versions FROM archivos_versiones GROUP BY sid_archivo) v ON v.sid_archivo = a.id_archivo ORDER BY a.id_archivo',
        [],
        connection,
    );
    return planPapelera(folders, files, selection);
}
function page(items, req) {
    const limit = Number(req.query.limit ?? 25),
        offset = Number(req.query.offset ?? 0);
    if (
        ![10, 25, 50, 100].includes(limit) ||
        !Number.isSafeInteger(offset) ||
        offset < 0
    )
        throw errorHttp(400, 'Paginación inválida');
    const search = String(req.query.q ?? '')
        .toLocaleLowerCase('es')
        .slice(0, 200);
    let rows = items.filter((item) =>
        `${item.name} ${item.path}`.toLocaleLowerCase('es').includes(search),
    );
    if (req.query.kind)
        rows = rows.filter((item) => item.kind === req.query.kind);
    if (req.query.state)
        rows = rows.filter((item) => item.state === req.query.state);
    if (req.query.sort === 'name')
        rows.sort(
            (a, b) =>
                a.name.localeCompare(b.name) ||
                clavePapelera(a).localeCompare(clavePapelera(b)),
        );
    else
        rows.sort(
            (a, b) =>
                String(b.deletedAt).localeCompare(String(a.deletedAt)) ||
                clavePapelera(a).localeCompare(clavePapelera(b)),
        );
    return {
        items: rows.slice(offset, offset + limit),
        total: rows.length,
        limit,
        offset,
    };
}
export async function listar(req, res) {
    const result = await transaction(async (connection) => {
        await configuracionArchivos(connection, true);
        return plan(connection);
    });
    res.json(
        page(
            result.items.map((item) => ({
                ...item,
                state: item.blocked
                    ? 'protegido'
                    : item.pending
                      ? 'pendiente'
                      : 'disponible',
            })),
            req,
        ),
    );
}
async function owned(id, user, connection) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw errorHttp(400, 'Operación inválida');
    const [operation] = await query(
        'SELECT * FROM papelera_operaciones WHERE id = ? AND usuario = ?',
        [id, user.id_usuario],
        connection,
    );
    if (!operation) throw errorHttp(404, 'Operación no encontrada');
    return operation;
}
export async function preparar(req, res) {
    validarCampos(req.body, ['seleccion']);
    const selection = req.body.seleccion ?? null;
    if (
        selection !== null &&
        (!Array.isArray(selection) ||
            !selection.length ||
            selection.length > 100 ||
            selection.some(
                (key) => !/^(archivos|carpetas):[a-zA-Z0-9]{10}$/.test(key),
            ))
    )
        throw errorHttp(400, 'Selección inválida');
    const id = randomUUID();
    await transaction(async (connection) => {
        await configuracionArchivos(connection, true);
        const snapshot = await plan(connection, selection);
        if (!snapshot.items.length)
            throw errorHttp(409, 'No hay elementos en esta selección');
        await insert(
            'papelera_operaciones',
            {
                id,
                usuario: req.user.id_usuario,
                actor: req.user.nombre,
                revision: snapshot.revision,
                seleccion: selection ? JSON.stringify(selection) : null,
            },
            connection,
        );
        for (const [position, item] of snapshot.items.entries()) {
            await insert(
                'papelera_operacion_items',
                {
                    operacion: id,
                    clave: clavePapelera(item),
                    estado: item.blocked ? 'omitido' : 'pendiente',
                    posicion: position,
                    detalle: JSON.stringify(item),
                    mensaje: item.blocked
                        ? 'Protección o contenido activo'
                        : null,
                },
                connection,
            );
        }
    });
    res.status(201).json({ id });
}
export async function confirmar(req, res) {
    await owned(req.params.id, req.user);
    await ejecutarPapelera(req.params.id, req.user.id_usuario, async () => {
        return transaction(async (connection) => {
            await configuracionArchivos(connection, true);
            const operation = await owned(req.params.id, req.user, connection);
            if (operation.estado !== 'preparada') return false;
            const [active] = await query(
                "SELECT id FROM papelera_operaciones WHERE estado = 'procesando' LIMIT 1",
                [],
                connection,
            );
            if (active)
                throw errorHttp(
                    409,
                    'Ya existe una limpieza en curso. Espera a que termine.',
                );
            const snapshot = await plan(connection, json(operation.seleccion));
            if (snapshot.revision !== operation.revision)
                throw errorHttp(
                    409,
                    'La papelera cambió. Cancela y consulta un nuevo resumen.',
                );
            for (const item of snapshot.items.filter((row) => !row.blocked)) {
                await update(
                    item.kind,
                    { en_purga: 1 },
                    item.kind === 'archivos' ? 'id_archivo' : 'id_carpeta',
                    item.id,
                    connection,
                );
            }
            await update(
                'papelera_operaciones',
                { estado: 'procesando' },
                'id',
                operation.id,
                connection,
            );
            return true;
        });
    });
    res.json({ id: req.params.id });
}
export async function estado(req, res) {
    const operation = await owned(req.params.id, req.user);
    const rows = await query(
        'SELECT * FROM papelera_operacion_items WHERE operacion = ? ORDER BY posicion',
        [operation.id],
    );
    const items = rows.map((row) => ({
        ...json(row.detalle),
        state: row.estado,
        message: row.mensaje,
    }));
    const counts = Object.fromEntries(
        ['pendiente', 'eliminando', 'eliminado', 'error', 'omitido'].map(
            (state) => [
                state,
                items.filter((item) => item.state === state).length,
            ],
        ),
    );
    res.json({
        id: operation.id,
        state: operation.estado,
        counts,
        count: items.length,
        files: items.filter((item) => item.kind === 'archivos').length,
        folders: items.filter((item) => item.kind === 'carpetas').length,
        versions: items.reduce((sum, item) => sum + item.versions, 0),
        current:
            items.find((item) => item.state === 'eliminando')?.name ?? null,
        ...page(items, req),
    });
}
export async function reciente(req, res) {
    try {
        const [row] = await query(
            "SELECT id FROM papelera_operaciones WHERE usuario = ? AND estado <> 'preparada' ORDER BY creada DESC LIMIT 1",
            [req.user.id_usuario],
        );
        res.json({ id: row?.id ?? null, available: true });
    } catch (error) {
        if (error.code !== 'ER_NO_SUCH_TABLE') throw error;
        // Despliegue gradual: conserva la limpieza anterior hasta activar las tablas.
        res.json({ id: null, available: false });
    }
}
export async function reintentar(req, res) {
    await owned(req.params.id, req.user);
    await ejecutarPapelera(req.params.id, req.user.id_usuario, async () => {
        return transaction(async (connection) => {
            await configuracionArchivos(connection, true);
            const operation = await owned(req.params.id, req.user, connection);
            if (operation.estado === 'procesando') return false;
            if (operation.estado !== 'terminada')
                throw errorHttp(409, 'La operación no admite reintento');
            const [active] = await query(
                "SELECT id FROM papelera_operaciones WHERE estado = 'procesando' LIMIT 1",
                [],
                connection,
            );
            if (active) throw errorHttp(409, 'Ya existe una limpieza en curso');
            await query(
                "UPDATE papelera_operacion_items SET estado = 'pendiente', mensaje = NULL WHERE operacion = ? AND estado = 'error'",
                [operation.id],
                connection,
            );
            await update(
                'papelera_operaciones',
                { estado: 'procesando' },
                'id',
                operation.id,
                connection,
            );
            return true;
        });
    });
    res.json({ id: req.params.id });
}
