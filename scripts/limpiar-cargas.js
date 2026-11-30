import db from '../config/db.js';
import { query, transaction } from '../helpers/dbHelpers.js';
import { limpiarCarga, expirationTime } from '../helpers/cargasReanudables.js';

// Ejecutar periódicamente en el mismo almacenamiento persistente de la API.
try {
    const rows = await query(
        'SELECT id_carga FROM cargas_reanudables WHERE expira <= UTC_TIMESTAMP() OR resultado IS NOT NULL',
    );
    for (const { id_carga } of rows) {
        await transaction(async (connection) => {
            const [row] = await query(
                'SELECT * FROM cargas_reanudables WHERE id_carga = ? FOR UPDATE',
                [id_carga],
                connection,
            );
            if (!row) return;
            if (!row.resultado && expirationTime(row.expira) > Date.now()) return;
            await limpiarCarga(id_carga);
            // Conserva recibos de cargas completas hasta su caducidad para reintentos idempotentes.
            if (expirationTime(row.expira) <= Date.now())
                await query('DELETE FROM cargas_reanudables WHERE id_carga = ?', [id_carga], connection);
        });
    }
} catch (error) {
    console.error(error.code || error.message);
    process.exitCode = 1;
} finally {
    await db.promise().end();
}
