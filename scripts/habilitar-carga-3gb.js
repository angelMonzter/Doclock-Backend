import { mkdir, writeFile } from 'node:fs/promises';
import db from '../config/db.js';
import { query, transaction } from '../helpers/dbHelpers.js';

// Ejecutar después de preparar-evolucion.js. No altera permisos ni cuotas totales.
try {
    await transaction(async (connection) => {
        const [config] = await query("SELECT * FROM configuracion_archivos WHERE ambito = 'global' FOR UPDATE", [], connection);
        if (!config) throw new Error('No existe configuración global');
        const [usage] = await query('SELECT COALESCE(SUM(tamano_bytes), 0) AS bytes FROM archivos_versiones', [], connection);
        if (config.almacenamiento_maximo_bytes !== null &&
            BigInt(config.almacenamiento_maximo_bytes) - BigInt(usage.bytes) < 3_000_000_000n) {
            throw new Error('No hay 3 GB libres en la cuota actual; no se modificó la configuración');
        }
        const roles = await query('SELECT id_rol, nombre, maximo_archivo_bytes FROM roles', [], connection);
        const directory = new URL('../backups/', import.meta.url);
        await mkdir(directory, { recursive: true });
        const file = new URL(`limites-3gb-${Date.now()}.json`, directory);
        await writeFile(file, JSON.stringify({ config, roles }, null, 2), { flag: 'wx' });
        await query("UPDATE configuracion_archivos SET tamano_maximo_bytes = ? WHERE ambito = 'global'", [3_000_000_000], connection);
        console.log('Límite global: 3000000000 bytes. Respaldo:', file.pathname);
        console.log('Los roles sin límite propio heredan el global. Los límites explícitos se conservan.');
    });
} catch (error) {
    console.error(error.code || error.message);
    process.exitCode = 1;
} finally {
    await db.promise().end();
}
