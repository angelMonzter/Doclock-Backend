import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import db from '../config/db.js';
import { query, transaction } from '../helpers/dbHelpers.js';

// Ejecución explícita; sin --apply solo inspecciona. No imprime credenciales.
try {
    const columns = await query('SHOW COLUMNS FROM configuracion_archivos');
    const [config] = await query("SELECT * FROM configuracion_archivos WHERE ambito = 'global'");
    if (!config) throw new Error('No existe configuración global');
    const [usage] = await query('SELECT COALESCE(SUM(tamano_bytes), 0) AS bytes FROM archivos_versiones');
    const [pending] = await query('SELECT COUNT(*) AS total FROM cargas_reanudables WHERE resultado IS NULL AND expira > UTC_TIMESTAMP()');
    console.log(JSON.stringify({ capacityBytes: config.almacenamiento_maximo_bytes, usedBytes: usage.bytes, pendingUploads: pending.total, levels: config.crecimiento_niveles ?? null }));
    if (process.argv.includes('--apply')) {
        if (Number(pending.total)) throw new Error('Hay cargas pendientes; no se ejecutó la migración');
        if (BigInt(usage.bytes) > 150_000_000_000n || BigInt(config.almacenamiento_maximo_bytes ?? 0) > 150_000_000_000n) throw new Error('La capacidad o uso actual supera 150 GB; no se ejecutó la migración');
        const [schema] = await query('SHOW CREATE TABLE configuracion_archivos');
        const directory = new URL('../backups/', import.meta.url);
        await mkdir(directory, { recursive: true });
        const backup = new URL(`crecimiento-almacenamiento-${Date.now()}.json`, directory);
        await writeFile(backup, JSON.stringify({ config, schema, usage, capturedAt: new Date().toISOString() }, null, 2), { flag: 'wx' });
        console.log('Respaldo:', fileURLToPath(backup));
        for (const field of ['crecimiento_niveles', 'ultima_ampliacion']) {
            if (!columns.some(column => column.Field === field)) await query('ALTER TABLE configuracion_archivos ADD COLUMN ' + field + ' JSON NULL');
        }
        const sql = (await readFile(new URL('../schema/crecimiento_almacenamiento.sql', import.meta.url), 'utf8')).replace(/^--.*$/gm, '');
        const statements = sql.split(';').map(value => value.trim()).filter(Boolean);
        await transaction(async connection => {
            // Bloquea el acceso de cargas a la configuración durante la activación.
            const [current] = await query("SELECT * FROM configuracion_archivos WHERE ambito = 'global' FOR UPDATE", [], connection);
            const [active] = await query('SELECT COUNT(*) AS total FROM cargas_reanudables WHERE resultado IS NULL AND expira > UTC_TIMESTAMP() FOR UPDATE', [], connection);
            if (Number(active.total)) throw new Error('Se inició una carga; activación cancelada');
            if (BigInt(current.almacenamiento_maximo_bytes ?? 0) > 150_000_000_000n) throw new Error('La cuota cambió; activación cancelada');
            // Conserva la fila exacta inmediatamente anterior a la activación.
            await writeFile(new URL(backup.href + '.before.json'), JSON.stringify(current, null, 2), { flag: 'wx' });
            for (const statement of statements) {
                if (/^(ALTER TABLE|START TRANSACTION|COMMIT)/i.test(statement)) continue;
                await query(statement, [], connection);
            }
            const [result] = await query("SELECT almacenamiento_maximo_bytes, crecimiento_niveles FROM configuracion_archivos WHERE ambito = 'global'", [], connection);
            const levels = typeof result.crecimiento_niveles === 'string' ? JSON.parse(result.crecimiento_niveles) : result.crecimiento_niveles;
            if (JSON.stringify(levels) !== JSON.stringify([50e9, 100e9, 150e9])) throw new Error('No se activaron los niveles esperados');
        });
        const [verified] = await query("SELECT almacenamiento_maximo_bytes, crecimiento_niveles, tamano_maximo_bytes, archivos_maximos_por_carga FROM configuracion_archivos WHERE ambito = 'global'");
        console.log('Migración confirmada:', JSON.stringify(verified));
    }
} catch (error) {
    console.error(error.code || error.message);
    process.exitCode = 1;
} finally {
    await db.promise().end();
}
