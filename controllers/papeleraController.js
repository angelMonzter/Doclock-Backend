import { cargarArbol } from '../helpers/proteccionCarpetas.js';
import { exigirSinProteccion } from '../helpers/arbolCarpetas.js';
import { query, transaction, update, remove } from '../helpers/dbHelpers.js';
import { configuracionArchivos } from '../helpers/documentos.js';
import registrarHistorial from '../helpers/historial.js';
import { borrarVersionesObjeto } from '../helpers/purgaS3.js';
import { errorHttp, validarCampos } from '../helpers/validaciones.js';

export async function pendientesPapelera() {
    const [row] = await query(
        'SELECT (SELECT COUNT(*) FROM archivos WHERE en_purga = 1) + (SELECT COUNT(*) FROM carpetas WHERE en_purga = 1) AS total',
    );
    return Number(row.total);
}

export async function vaciar(req, res) {
    let omitidos = 0;
    validarCampos(req.body || {}, ['solo_pendientes']);
    if (
        req.body?.solo_pendientes !== undefined &&
        typeof req.body.solo_pendientes !== 'boolean'
    ) {
        throw errorHttp(400, 'Solicitud de limpieza inválida');
    }
    const eliminados = req.body?.solo_pendientes
        ? 0
        : await transaction(async (connection) => {
              await configuracionArchivos(connection, true);
              const tree = await cargarArbol(connection);
              const files = await query(
                  'SELECT * FROM archivos FOR UPDATE',
                  [],
                  connection,
              );
              let total = 0;
              for (const [table, field] of [
                  ['archivos', 'id_archivo'],
                  ['carpetas', 'id_carpeta'],
              ]) {
                  const rows = await query(
                      'SELECT * FROM ' +
                          table +
                          ' WHERE activo = 0 AND en_purga = 0 FOR UPDATE',
                      [],
                      connection,
                  );
                  for (const row of rows) {
                      const folderId =
                          table === 'carpetas'
                              ? row.id_carpeta
                              : row.sid_carpeta;
                      const branch =
                          table === 'carpetas' ? tree.rama(folderId) : [];
                      const ids = new Set(
                          branch.map((folder) => folder.id_carpeta),
                      );
                      const blocked =
                          tree.proteccion(folderId) ||
                          branch.some(
                              (folder) =>
                                  Number(folder.protegida) === 1 ||
                                  Number(folder.activo) === 1,
                          ) ||
                          files.some(
                              (file) =>
                                  ids.has(file.sid_carpeta) &&
                                  Number(file.activo) === 1,
                          );
                      if (blocked) {
                          omitidos++;
                          continue;
                      }
                      await update(
                          table,
                          { en_purga: 1 },
                          field,
                          row[field],
                          connection,
                      );
                      await registrarHistorial(
                          req,
                          {
                              accion: 'eliminar_definitivamente',
                              entidad: table,
                              id: row[field],
                              descripcion:
                                  'Eliminado del sistema; limpieza del almacenamiento pendiente',
                              antes: row,
                          },
                          connection,
                      );
                      total++;
                  }
              }
              return total;
          });

    // El estado anterior queda confirmado antes de tocar S3: no se puede restaurar
    // un archivo cuyas versiones hayan empezado a borrarse. Se reintenta al vaciar.
    const pending = await query(
        "SELECT id_archivo AS id, 'archivos' AS kind FROM archivos WHERE en_purga = 1 UNION ALL SELECT c.id_carpeta AS id, 'carpetas' AS kind FROM carpetas c WHERE c.en_purga = 1 AND NOT EXISTS (SELECT 1 FROM carpetas h WHERE h.sid_carpeta_padre = c.id_carpeta) AND NOT EXISTS (SELECT 1 FROM archivos a WHERE a.sid_carpeta = c.id_carpeta) LIMIT 20",
    );
    const deadline = Date.now() + 20000;
    for (const item of pending) {
        if (Date.now() > deadline) break;
        try {
            await transaction(async (connection) => {
                await configuracionArchivos(connection, true);
                const field =
                    item.kind === 'archivos' ? 'id_archivo' : 'id_carpeta';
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
                    if (Number(contents.total)) return;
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
                    );
                }
                await remove(item.kind, field, item.id, connection);
                await registrarHistorial(
                    req,
                    {
                        accion: 'liberar_espacio',
                        entidad: item.kind,
                        id: item.id,
                        descripcion:
                            'Eliminación del almacenamiento completada',
                        antes: row,
                    },
                    connection,
                );
            });
        } catch (error) {
            // Las referencias y los bytes permanecen en BD para reintentar incluso
            // después de un reinicio o un COMMIT de resultado desconocido.
            console.error(
                'Limpieza de papelera pendiente:',
                item.id,
                error.code || error.name,
            );
        }
    }
    const pendientes = await pendientesPapelera();
    res.json({
        eliminados,
        pendientes,
        msg: omitidos
            ? 'Se conservaron los elementos protegidos y las carpetas con contenido activo. Revisa su protección antes de volver a vaciar la papelera.'
            : pendientes
              ? 'Los elementos se retiraron de la papelera. Queda espacio por liberar; puedes reintentar la limpieza.'
              : 'La papelera se vació y la limpieza del almacenamiento terminó.',
    });
}
