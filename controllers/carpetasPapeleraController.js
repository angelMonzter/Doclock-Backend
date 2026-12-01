import { randomUUID } from 'node:crypto';
import { query, transaction, update } from '../helpers/dbHelpers.js';
import {
    configuracionArchivos,
    categoriaActiva,
    carpetaActiva,
} from '../helpers/documentos.js';
import { cargarArbol } from '../helpers/proteccionCarpetas.js';
import {
    exigirSinProteccion,
    resumenEliminacion,
} from '../helpers/arbolCarpetas.js';
import { conS3 } from '../helpers/s3Transaction.js';
import { sincronizarCarpeta } from '../helpers/carpetasS3.js';
import registrarHistorial from '../helpers/historial.js';
import {
    errorHttp,
    validarCampos,
    validarId,
} from '../helpers/validaciones.js';

async function contexto(id, connection, activo = 1) {
    await configuracionArchivos(connection, true);
    const tree = await cargarArbol(connection);
    const root = tree.porId.get(id);
    if (!root || root.en_purga || Number(root.activo) !== activo) {
        throw errorHttp(404, 'Carpeta no encontrada en el estado solicitado');
    }
    const folders = tree.rama(id);
    const ids = folders.map((row) => row.id_carpeta);
    const files = await query(
        'SELECT * FROM archivos WHERE sid_carpeta IN (' +
            ids.map(() => '?').join(',') +
            ') FOR UPDATE',
        ids,
        connection,
    );
    return { tree, root, folders, files };
}

export async function previsualizarEliminacion(req, res) {
    const id = validarId(req.params.id);
    const result = await transaction(async (connection) => {
        const { tree, files } = await contexto(id, connection);
        return resumenEliminacion(tree, id, files);
    });
    res.json(result);
}

export async function proteger(req, res) {
    validarCampos(req.body, ['protegida']);
    if (typeof req.body.protegida !== 'boolean')
        throw errorHttp(400, 'Protección inválida');
    const id = validarId(req.params.id);
    await transaction(async (connection) => {
        const { root, folders, files } = await contexto(id, connection);
        if ([...folders, ...files].some((row) => Number(row.en_purga) === 1)) {
            throw errorHttp(
                409,
                'Hay contenido en eliminación definitiva. Espera a que termine antes de cambiar la protección.',
            );
        }
        const data = { protegida: req.body.protegida ? 1 : 0 };
        await update('carpetas', data, 'id_carpeta', id, connection);
        await registrarHistorial(
            req,
            {
                accion: data.protegida ? 'proteger' : 'desproteger',
                entidad: 'carpetas',
                id,
                descripcion: data.protegida
                    ? 'Carpeta protegida contra eliminación'
                    : 'Protección de carpeta retirada',
                antes: root,
                despues: data,
            },
            connection,
        );
    });
    res.json({
        msg: req.body.protegida ? 'Carpeta protegida' : 'Carpeta desprotegida',
    });
}

async function cambiarRegistros(
    req,
    connection,
    folders,
    files,
    data,
    restaurar,
) {
    for (const [table, field, rows] of [
        ['carpetas', 'id_carpeta', folders],
        ['archivos', 'id_archivo', files],
    ]) {
        for (const row of rows) {
            await update(table, data, field, row[field], connection);
            await registrarHistorial(
                req,
                {
                    accion: restaurar ? 'restaurar' : 'eliminar',
                    entidad: table,
                    id: row[field],
                    descripcion: restaurar
                        ? 'Recuperado junto con su carpeta'
                        : 'Enviado a papelera junto con su carpeta',
                    antes: row,
                    despues: data,
                },
                connection,
            );
        }
    }
}

export async function eliminar(req, res) {
    validarCampos(req.body || {}, ['revision']);
    const id = validarId(req.params.id);
    await transaction(async (connection) => {
        const { tree, folders, files } = await contexto(id, connection);
        exigirSinProteccion(tree, id, true);
        if (
            req.body?.revision !== resumenEliminacion(tree, id, files).revision
        ) {
            throw errorHttp(
                409,
                'El contenido cambió o falta la confirmación. Revisa de nuevo el resumen antes de eliminar.',
            );
        }
        if ([...folders, ...files].some((row) => Number(row.en_purga) === 1)) {
            throw errorHttp(
                409,
                'Hay contenido en eliminación definitiva. Espera a que termine.',
            );
        }
        const data = {
            activo: 0,
            fecha_eliminacion: new Date(),
            sid_usuario_eliminacion: req.user.id_usuario,
            lote_eliminacion: randomUUID(),
            raiz_eliminacion: id,
        };
        await cambiarRegistros(
            req,
            connection,
            folders.filter((row) => Number(row.activo) === 1),
            files.filter((row) => Number(row.activo) === 1),
            data,
            false,
        );
    });
    res.json({ msg: 'Carpeta y contenido enviados a papelera' });
}

export async function restaurar(req, res) {
    const id = validarId(req.params.id);
    await conS3(async (connection, s3) => {
        const { tree, root, folders, files } = await contexto(
            id,
            connection,
            0,
        );
        await carpetaActiva(root.sid_carpeta_padre, connection);
        if (
            root.raiz_eliminacion &&
            root.raiz_eliminacion !== id &&
            Number(tree.porId.get(root.raiz_eliminacion)?.activo) !== 1
        ) {
            throw errorHttp(
                409,
                'Restaura primero la carpeta principal de esta eliminación.',
            );
        }
        const pertenece = (row) =>
            Number(row.activo) === 0 &&
            root.lote_eliminacion &&
            row.lote_eliminacion === root.lote_eliminacion;
        const restoreFolders = root.lote_eliminacion
            ? folders.filter(pertenece)
            : [root];
        const restoreFiles = root.lote_eliminacion
            ? files.filter(pertenece)
            : [];
        if (
            [...restoreFolders, ...restoreFiles].some(
                (row) => Number(row.en_purga) === 1,
            )
        ) {
            throw errorHttp(
                409,
                'Este contenido ya está en eliminación definitiva y no se puede restaurar.',
            );
        }
        for (const category of new Set(
            restoreFiles.map((row) => row.sid_categoria),
        )) {
            await categoriaActiva(category, connection);
        }
        const data = {
            activo: 1,
            fecha_eliminacion: null,
            sid_usuario_eliminacion: null,
            lote_eliminacion: null,
            raiz_eliminacion: null,
        };
        await cambiarRegistros(
            req,
            connection,
            restoreFolders,
            restoreFiles,
            data,
            true,
        );
        await sincronizarCarpeta(id, connection, s3);
    });
    res.json({ msg: 'Carpeta y contenido de esta eliminación restaurados' });
}
