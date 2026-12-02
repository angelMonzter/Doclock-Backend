import { cargarArbol } from './proteccionCarpetas.js';
import { exigirSinProteccion } from './arbolCarpetas.js';
import { query, remove } from './dbHelpers.js';
import { configuracionArchivos } from './documentos.js';
import registrarHistorial from './historial.js';
import { borrarVersionesObjeto } from './purgaS3.js';
import { errorHttp } from './validaciones.js';

// El llamador aporta la transacción; permite confirmar limpieza y progreso juntos.
export async function eliminarElementoPapelera(
    req,
    item,
    connection,
    verificar = false,
) {
    await configuracionArchivos(connection, true);
    const field = item.kind === 'archivos' ? 'id_archivo' : 'id_carpeta';
    const [row] = await query(
        'SELECT * FROM ' +
            item.kind +
            ' WHERE ' +
            field +
            ' = ? AND en_purga = 1 FOR UPDATE',
        [item.id],
        connection,
    );
    if (!row) return;
    const tree = await cargarArbol(connection);
    exigirSinProteccion(
        tree,
        item.kind === 'carpetas' ? row.id_carpeta : row.sid_carpeta,
        item.kind === 'carpetas',
    );
    if (item.kind === 'carpetas') {
        const [contents] = await query(
            'SELECT (SELECT COUNT(*) FROM carpetas WHERE sid_carpeta_padre = ?) + (SELECT COUNT(*) FROM archivos WHERE sid_carpeta = ?) AS total',
            [item.id, item.id],
            connection,
        );
        if (Number(contents.total))
            throw errorHttp(
                409,
                'La carpeta conserva elementos pendientes de eliminar',
            );
    }
    if (item.kind === 'archivos') {
        const versions = await query(
            'SELECT * FROM archivos_versiones WHERE sid_archivo = ? FOR UPDATE',
            [item.id],
            connection,
        );
        for (const version of versions)
            await borrarVersionesObjeto(
                version.ruta_s3,
                version.s3_version_id,
                false,
                verificar,
            );
        await query(
            'DELETE FROM archivos_versiones WHERE sid_archivo = ?',
            [item.id],
            connection,
        );
    } else if (row.ruta_s3) {
        await borrarVersionesObjeto(
            row.ruta_s3,
            row.s3_version_id,
            true,
            verificar,
        );
    }
    await remove(item.kind, field, item.id, connection);
    await registrarHistorial(
        req,
        {
            accion: 'liberar_espacio',
            entidad: item.kind,
            id: item.id,
            descripcion: 'Eliminación del almacenamiento completada',
            antes: row,
        },
        connection,
    );
}
