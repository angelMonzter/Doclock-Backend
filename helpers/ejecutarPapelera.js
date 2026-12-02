import db from '../config/db.js';
import { query, transaction } from './dbHelpers.js';
import { procesarSiguiente } from './trashWorker.js';
import { errorHttp } from './validaciones.js';
import {
    conDiagnosticoPapelera,
    diagnosticoPapelera,
} from './diagnosticoPapelera.js';

const mensajeInterrumpida =
    'No se completó la eliminación. Inténtalo más tarde.';

async function cerrarPendientes(id) {
    await transaction(async (connection) => {
        await query(
            "UPDATE papelera_operacion_items SET estado = 'error', mensaje = ? WHERE operacion = ? AND estado IN ('pendiente','eliminando')",
            [mensajeInterrumpida, id],
            connection,
        );
        await query(
            "UPDATE papelera_operaciones SET estado = 'terminada' WHERE id = ? AND estado = 'procesando'",
            [id],
            connection,
        );
    });
}

// El mismo bloqueo que el worker anterior evita competir durante una actualización.
// Se mantiene durante toda la solicitud, incluida la preparación y el cierre.
export async function ejecutarPapelera(id, usuario, preparar) {
    const lock = await db.promise().getConnection();
    let acquired = false;
    try {
        const [[result]] = await lock.query(
            "SELECT GET_LOCK('documentos_papelera_worker', 0) AS acquired",
        );
        acquired = Boolean(Number(result.acquired));
        if (!acquired)
            throw errorHttp(
                409,
                'Hay otra eliminación en curso. Inténtalo más tarde.',
            );
        return await conDiagnosticoPapelera(
            { operacion: id, usuario },
            async () => {
                diagnosticoPapelera('solicitud:preparar');
                const anteriores = await query(
                    "SELECT id FROM papelera_operaciones WHERE estado = 'procesando'",
                );
                for (const anterior of anteriores) {
                    diagnosticoPapelera('operacion:interrumpida', {
                        operacionAnterior: anterior.id,
                    });
                    await cerrarPendientes(anterior.id);
                }
                if (!(await preparar())) return;
                const started = Date.now();
                const signal = AbortSignal.timeout(45000);
                diagnosticoPapelera('operacion:inicio', {
                    perfil: process.env.AWS_PROFILE || '(cadena SDK)',
                    origenCredenciales:
                        process.env.AWS_ACCESS_KEY_ID &&
                        process.env.AWS_SECRET_ACCESS_KEY
                            ? 'variables explicitas'
                            : 'cadena SDK',
                    region: process.env.AWS_REGION || 'us-east-1',
                    bucket: process.env.S3_BUCKET,
                    endpointPersonalizado: Boolean(process.env.S3_ENDPOINT),
                });
                try {
                    await conDiagnosticoPapelera({ signal }, async () => {
                        while (!signal.aborted) {
                            if (
                                !(await procesarSiguiente({
                                    operationId: id,
                                    lockHeld: true,
                                }))
                            )
                                break;
                        }
                    });
                } catch (error) {
                    diagnosticoPapelera('operacion:error', {}, error);
                    throw error;
                } finally {
                    await cerrarPendientes(id);
                    diagnosticoPapelera('operacion:finalizada', {
                        duracionMs: Date.now() - started,
                        limiteAlcanzado: signal.aborted,
                    });
                }
            },
        );
    } catch (error) {
        diagnosticoPapelera(
            'solicitud:error',
            { operacion: id, usuario },
            error,
        );
        throw error;
    } finally {
        try {
            if (acquired)
                await lock.query(
                    "SELECT RELEASE_LOCK('documentos_papelera_worker')",
                );
        } finally {
            lock.release();
        }
    }
}
