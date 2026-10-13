import db from '../config/db.js';
import { query } from '../helpers/dbHelpers.js';

// Migración aditiva e idempotente: no elimina documentos ni concede permisos.
try {
    for (const [table, field] of [
        ['roles', 'puede_vaciar_papelera'],
        ['archivos', 'en_purga'],
        ['carpetas', 'en_purga'],
    ]) {
        const columns = await query('SHOW COLUMNS FROM ' + table);
        if (!columns.some((column) => column.Field === field)) {
            await query(
                'ALTER TABLE ' +
                    table +
                    ' ADD COLUMN ' +
                    field +
                    ' TINYINT(1) NOT NULL DEFAULT 0',
            );
            console.log('Columna añadida:', table + '.' + field);
        }
    }
    console.log(
        'Papelera preparada. Permiso nuevo desactivado para todos los roles.',
    );
} catch (error) {
    console.error(error.code || error.message);
    process.exitCode = 1;
} finally {
    await db.promise().end();
}
