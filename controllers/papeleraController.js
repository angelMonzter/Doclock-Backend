import { eliminarElementoPapelera } from '../helpers/eliminarElementoPapelera.js';
import { cargarArbol } from '../helpers/proteccionCarpetas.js';
import { query, transaction, update } from '../helpers/dbHelpers.js';
import { configuracionArchivos } from '../helpers/documentos.js';
import registrarHistorial from '../helpers/historial.js';
import { errorHttp, validarCampos } from '../helpers/validaciones.js';
import { randomUUID } from 'node:crypto';
import {
    conDiagnosticoPapelera,
    diagnosticoPapelera,
} from '../helpers/diagnosticoPapelera.js';

export async function pendientesPapelera() {
    const [row] = await query(
        'SELECT (SELECT COUNT(*) FROM archivos WHERE en_purga = 1) + (SELECT COUNT(*) FROM carpetas WHERE en_purga = 1) AS total',
    );
    return Number(row.total);
}

export async function vaciar(req, res) {
    return conDiagnosticoPapelera(
        {
            operacion: randomUUID(),
            usuario: req.user.id_usuario,
            flujo: 'compatibilidad',
        },
        () => vaciarCompatible(req, res),
    );
}

async function vaciarCompatible(req, res) {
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
            await conDiagnosticoPapelera(
                { elemento: `${item.kind}:${item.id}` },
                () =>
                    transaction(async (connection) => {
                        await eliminarElementoPapelera(req, item, connection);
                    }),
            );
        } catch (error) {
            // Las referencias y los bytes permanecen en BD para reintentar incluso
            // después de un reinicio o un COMMIT de resultado desconocido.
            diagnosticoPapelera(
                'elemento:error',
                { elemento: `${item.kind}:${item.id}` },
                error,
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
