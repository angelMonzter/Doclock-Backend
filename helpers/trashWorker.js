import db from '../config/db.js';
import { query, transaction, update } from './dbHelpers.js';
import { configuracionArchivos } from './documentos.js';
import { eliminarElementoPapelera } from './eliminarElementoPapelera.js';
import {
    conDiagnosticoPapelera,
    diagnosticoPapelera,
} from './diagnosticoPapelera.js';

export function mensajeLimpieza(error) {
    if (error.name === 'AccessDenied' || error.code === 'AccessDenied')
        return 'No se pudo completar la eliminación en el almacenamiento. Inténtalo más tarde; si persiste, contacta al administrador.';
    if (/versión del marcador/.test(error.message))
        return 'Falta la versión del marcador de carpeta. Requiere revisión del administrador.';
    if (error.status === 409) return error.message.slice(0, 255);
    if (error.status === 403)
        return 'El usuario que inició la operación ya no tiene permiso para vaciar papelera.';
    return 'No se pudo confirmar la eliminación. Inténtalo más tarde.';
}

// Un bloqueo de sesión MySQL evita workers simultáneos incluso con varios procesos PM2.
// Cada invocación procesa como máximo un elemento. Los estados sobreviven reinicios.
export async function procesarSiguiente({
    operationId,
    lockHeld = false,
} = {}) {
    const lock = lockHeld ? null : await db.promise().getConnection();
    try {
        if (lock) {
            const [[result]] = await lock.query(
                "SELECT GET_LOCK('documentos_papelera_worker', 0) AS acquired",
            );
            if (!Number(result.acquired)) return false;
        }
        const [job] = await query(
            "SELECT * FROM papelera_operaciones WHERE estado = 'procesando'" +
                (operationId ? ' AND id = ?' : '') +
                ' ORDER BY creada LIMIT 1',
            operationId ? [operationId] : [],
        );
        if (!job) return false;
        const [item] = await query(
            "SELECT * FROM papelera_operacion_items WHERE operacion = ? AND estado IN ('pendiente','eliminando') ORDER BY posicion LIMIT 1",
            [job.id],
        );
        if (!item) {
            await update(
                'papelera_operaciones',
                { estado: 'terminada' },
                'id',
                job.id,
            );
            return false;
        }
        await query(
            "UPDATE papelera_operacion_items SET estado = 'eliminando', mensaje = NULL WHERE operacion = ? AND clave = ?",
            [job.id, item.clave],
        );
        await conDiagnosticoPapelera(
            { operacion: job.id, elemento: item.clave },
            async () => {
                diagnosticoPapelera('elemento:inicio');
                try {
                    const detail =
                        typeof item.detalle === 'string'
                            ? JSON.parse(item.detalle)
                            : item.detalle;
                    await transaction(async (connection) => {
                        await configuracionArchivos(connection, true);
                        const [user] = await query(
                            'SELECT u.id_usuario, u.nombre, r.puede_ver_archivos, r.puede_vaciar_papelera FROM usuarios u JOIN roles r ON r.id_rol = u.sid_rol WHERE u.id_usuario = ? AND u.activo = 1 AND r.activo = 1',
                            [job.usuario],
                            connection,
                        );
                        if (
                            !user ||
                            !Number(user.puede_ver_archivos) ||
                            !Number(user.puede_vaciar_papelera)
                        )
                            throw Object.assign(new Error('Permiso revocado'), {
                                status: 403,
                            });
                        await eliminarElementoPapelera(
                            { user },
                            detail,
                            connection,
                            true,
                        );
                        await query(
                            "UPDATE papelera_operacion_items SET estado = 'eliminado', mensaje = 'Eliminación confirmada' WHERE operacion = ? AND clave = ?",
                            [job.id, item.clave],
                            connection,
                        );
                    });
                    diagnosticoPapelera('elemento:confirmado');
                } catch (error) {
                    diagnosticoPapelera('elemento:error', {}, error);
                    await query(
                        "UPDATE papelera_operacion_items SET estado = 'error', mensaje = ? WHERE operacion = ? AND clave = ? AND estado <> 'eliminado'",
                        [mensajeLimpieza(error), job.id, item.clave],
                    );
                }
            },
        );
        // Cerrar en la misma pasada: no depender de otro ciclo del worker.
        await query(
            "UPDATE papelera_operaciones SET estado = 'terminada' WHERE id = ? AND NOT EXISTS (SELECT 1 FROM papelera_operacion_items WHERE operacion = ? AND estado IN ('pendiente','eliminando'))",
            [job.id, job.id],
        );
        return true;
    } finally {
        if (lock) {
            try {
                await lock.query(
                    "SELECT RELEASE_LOCK('documentos_papelera_worker')",
                );
            } finally {
                lock.release();
            }
        }
    }
}
