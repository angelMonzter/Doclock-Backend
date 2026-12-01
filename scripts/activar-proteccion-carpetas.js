import { mkdir, writeFile } from 'node:fs/promises';
import db from '../config/db.js';

const connection = await db.promise().getConnection();
try {
    const tables = ['roles', 'carpetas', 'archivos'];
    const backup = {};
    for (const table of tables) {
        const [schema] = await connection.query(`SHOW CREATE TABLE ${table}`);
        const [rows] = await connection.query(`SELECT * FROM ${table}`);
        backup[table] = { schema, rows };
    }
    if (!process.argv.includes('--apply')) {
        console.log('Inspección completada; usa --apply para activar.');
    } else {
        const directory = new URL('../backups/', import.meta.url);
        await mkdir(directory, { recursive: true });
        const path = new URL(`proteccion-carpetas-${Date.now()}.json`, directory);
        await writeFile(path, JSON.stringify(backup, null, 2), { flag: 'wx' });
        console.log('Respaldo de las tablas afectadas:', path.pathname);
        const additions = {
            roles: { puede_eliminar_carpetas: 'TINYINT(1) NOT NULL DEFAULT 0', puede_proteger_carpetas: 'TINYINT(1) NOT NULL DEFAULT 0' },
            carpetas: { protegida: 'TINYINT(1) NOT NULL DEFAULT 0', lote_eliminacion: 'CHAR(36) NULL', raiz_eliminacion: 'CHAR(10) NULL' },
            archivos: { lote_eliminacion: 'CHAR(36) NULL', raiz_eliminacion: 'CHAR(10) NULL' },
        };
        for (const table of tables) {
            const [columns] = await connection.query(`SHOW COLUMNS FROM ${table}`);
            for (const [name, definition] of Object.entries(additions[table])) {
                if (!columns.some((column) => column.Field === name)) {
                    await connection.query(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
                }
            }
            if (table !== 'roles') {
                const [indexes] = await connection.query(`SHOW INDEX FROM ${table}`);
                if (!indexes.some((index) => index.Key_name === `idx_${table}_lote`)) {
                    await connection.query(`ALTER TABLE ${table} ADD INDEX idx_${table}_lote (lote_eliminacion)`);
                }
            }
        }
        await connection.beginTransaction();
        try {
            await connection.query('UPDATE roles SET puede_eliminar_carpetas = 1 WHERE puede_gestionar_carpetas = 1 AND puede_eliminar_archivos = 1');
            await connection.query("UPDATE roles SET puede_proteger_carpetas = 1 WHERE id_rol = 'ROLADMIN01' AND puede_gestionar_usuarios = 1 AND puede_gestionar_carpetas = 1");
            await connection.commit();
        } catch (error) {
            await connection.rollback();
            throw error;
        }
        const [roles] = await connection.query('SELECT nombre, puede_eliminar_carpetas, puede_proteger_carpetas FROM roles');
        console.log('Migración aplicada:', JSON.stringify(roles));
    }
} catch (error) {
    console.error(error.code || error.message);
    process.exitCode = 1;
} finally {
    connection.release();
    await db.promise().end();
}
