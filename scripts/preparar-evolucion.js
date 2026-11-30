import { readFile } from 'node:fs/promises';
import db from '../config/db.js';
import { query } from '../helpers/dbHelpers.js';
import { permisosEliminacion } from '../helpers/permisosEliminacion.js';

// Ejecutar explícitamente durante el despliegue. No concede permisos ni aumenta límites existentes.
try {
    const columns = await query('SHOW COLUMNS FROM roles');
    const definitions = Object.fromEntries(
        Object.values(permisosEliminacion).map((field) => [field, 'TINYINT(1) NOT NULL DEFAULT 0']),
    );
    definitions.maximo_archivo_bytes = 'BIGINT UNSIGNED NULL';
    for (const [field, type] of Object.entries(definitions)) {
        if (!columns.some((column) => column.Field === field)) {
            await query('ALTER TABLE roles ADD COLUMN ' + field + ' ' + type);
            console.log('Añadida:', field);
        }
    }
    await query(await readFile(new URL('../schema/cargas.sql', import.meta.url), 'utf8'));
    await query(await readFile(new URL('../schema/estadisticas.sql', import.meta.url), 'utf8'));
    // Reconstruye solo versiones aún disponibles; no inventa eventos ya purgados.
    await query(
        'INSERT IGNORE INTO estadisticas_cargas (id_version, sid_categoria, tamano_bytes, es_version, fecha) SELECT v.id_version, a.sid_categoria, v.tamano_bytes, v.numero_version > 1, v.fecha_creacion FROM archivos_versiones v INNER JOIN archivos a ON a.id_archivo = v.sid_archivo',
    );
    console.log('Migración terminada. Asigna los nuevos permisos y límites desde otro rol administrador.');
} catch (error) {
    console.error(error.code || error.message);
    process.exitCode = 1;
} finally {
    await db.promise().end();
}
