import { verificarOrigen } from '../helpers/proteccionCarpetas.js';
export {
    eliminar,
    restaurar,
    previsualizarEliminacion,
    proteger,
} from './carpetasPapeleraController.js';
//code mode S3
import { conS3 } from '../helpers/s3Transaction.js';
import { segmentoCarpeta, sincronizarCarpeta } from '../helpers/carpetasS3.js';
import { find, findOne, insert, query, update } from '../helpers/dbHelpers.js';
import generarId from '../helpers/generarId.js';
import registrarHistorial from '../helpers/historial.js';
import { carpetaActiva, configuracionArchivos } from '../helpers/documentos.js';
import {
    errorHttp,
    opcional,
    paginacion,
    texto,
    validarCampos,
    validarId,
} from '../helpers/validaciones.js';

const validar = (body, parcial = false) => {
    validarCampos(body, ['nombre', 'descripcion', 'sid_carpeta_padre']);
    const data = {};
    if (!parcial || body.nombre !== undefined)
        data.nombre = segmentoCarpeta(texto(body.nombre, 'nombre', 150));
    if (!parcial || body.descripcion !== undefined)
        data.descripcion = opcional(body.descripcion, 'descripcion', 500);
    if (!parcial || body.sid_carpeta_padre !== undefined) {
        data.sid_carpeta_padre =
            body.sid_carpeta_padre == null
                ? null
                : validarId(body.sid_carpeta_padre);
    }
    if (!Object.keys(data).length)
        throw errorHttp(400, 'No hay datos para actualizar');
    return data;
};

const revisarPadre = async (id, padre, connection) => {
    const visitadas = new Set([id]);
    let actual = padre;
    while (actual !== null) {
        if (visitadas.has(actual))
            throw errorHttp(
                409,
                'La ubicación produciría un ciclo de carpetas',
            );
        visitadas.add(actual);
        const row = await carpetaActiva(actual, connection);
        actual = row.sid_carpeta_padre;
    }
};

export const listar = async (req, res) => {
    const trash = req.query.papelera === '1';
    const where = { activo: trash ? 0 : 1, ...(trash ? { en_purga: 0 } : {}) };
    if (req.query.sid_carpeta_padre !== undefined)
        where.sid_carpeta_padre =
            req.query.sid_carpeta_padre === 'raiz'
                ? null
                : validarId(req.query.sid_carpeta_padre);
    const rows = await find(trash ? 'carpetas' : 'vista_carpetas', {
        ...paginacion(req),
        where,
        orderBy: 'nombre ASC, id_carpeta ASC',
    });
    // SELECT * también admite instalaciones anteriores a la migración.
    // Solo se incorpora la protección a la respuesta pública de la vista.
    const protection = await query('SELECT * FROM carpetas');
    const byId = new Map(
        protection.map((row) => [row.id_carpeta, row.protegida]),
    );
    res.json(
        rows.map((row) => ({
            ...row,
            protegida: byId.get(row.id_carpeta) ?? 0,
        })),
    );
};

export const obtener = async (req, res) => {
    const state = await findOne(
        'carpetas',
        'id_carpeta',
        validarId(req.params.id),
    );
    if (!state || state.en_purga) throw errorHttp(404, 'Carpeta no encontrada');
    const rows = await find('vista_carpetas', {
        where: { id_carpeta: validarId(req.params.id) },
        limit: 1,
    });
    if (!rows[0]) throw errorHttp(404, 'Carpeta no encontrada');
    res.json({ ...rows[0], protegida: state.protegida ?? 0 });
};

export const crear = async (req, res) => {
    const data = validar(req.body);
    const id = generarId();
    await conS3(async (connection, s3) => {
        await configuracionArchivos(connection, true);
        await revisarPadre(id, data.sid_carpeta_padre, connection);
        await insert(
            'carpetas',
            {
                id_carpeta: id,
                ...data,
                sid_usuario_creacion: req.user.id_usuario,
            },
            connection,
        );
        await sincronizarCarpeta(id, connection, s3);
        await registrarHistorial(
            req,
            {
                accion: 'crear',
                entidad: 'carpetas',
                id,
                descripcion: 'Carpeta creada',
                despues: data,
            },
            connection,
        );
    });
    res.status(201).json({ msg: 'Carpeta creada', id_carpeta: id });
};

export const actualizar = async (req, res) => {
    const id = validarId(req.params.id);
    const data = validar(req.body, true);
    await conS3(async (connection, s3) => {
        await configuracionArchivos(connection, true);
        const antes = await carpetaActiva(id, connection);
        if (
            (data.nombre !== undefined && data.nombre !== antes.nombre) ||
            (data.sid_carpeta_padre !== undefined &&
                data.sid_carpeta_padre !== antes.sid_carpeta_padre)
        ) {
            await verificarOrigen(id, connection, true);
        }
        await revisarPadre(
            id,
            data.sid_carpeta_padre === undefined
                ? antes.sid_carpeta_padre
                : data.sid_carpeta_padre,
            connection,
        );
        await update('carpetas', data, 'id_carpeta', id, connection);
        await sincronizarCarpeta(id, connection, s3);
        await registrarHistorial(
            req,
            {
                accion: 'actualizar',
                entidad: 'carpetas',
                id,
                descripcion: 'Carpeta actualizada',
                antes,
                despues: data,
            },
            connection,
        );
    });
    res.json({ msg: 'Carpeta actualizada' });
};
