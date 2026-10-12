import { mkdir, writeFile } from 'node:fs/promises';
import db from '../config/db.js';
import { query, transaction, update } from '../helpers/dbHelpers.js';
import registrarHistorial from '../helpers/historial.js';

//code mode S3: preparación idempotente; nunca recrea tablas ni toca objetos AWS.
try {
    const columns = {
        carpetas: { ruta_s3: 'VARCHAR(1024) NULL', s3_version_id: 'VARCHAR(1024) NULL' },
        archivos_versiones: { s3_version_id: 'VARCHAR(1024) NULL' },
    };
    for (const [table, fields] of Object.entries(columns)) {
        const current = await query('SHOW COLUMNS FROM ' + table);
        for (const [field, definition] of Object.entries(fields)) {
            if (!current.some((column) => column.Field === field)) {
                await query('ALTER TABLE ' + table + ' ADD COLUMN ' + field + ' ' + definition);
                console.log('Columna añadida:', table + '.' + field);
            }
        }
    }
    await transaction(async (connection) => {
        const [before] = await query("SELECT * FROM configuracion_archivos WHERE ambito = 'global' FOR UPDATE", [], connection);
        if (!before) throw new Error('Falta la configuración global; créala desde el sistema');
        const [usage] = await query('SELECT COALESCE(SUM(tamano_bytes), 0) AS bytes FROM archivos_versiones', [], connection);
        if (BigInt(usage.bytes) > 32212254720n) throw new Error('El uso actual supera la cuota acordada');
        const after = {
            tamano_maximo_bytes: 20971520,
            archivos_maximos_por_carga: 10,
            almacenamiento_maximo_bytes: 32212254720,
            dias_papelera: 30, permitir_descargas: 1, permitir_reemplazar_archivos: 1,
        };
        if (Object.entries(after).every(([key, value]) => Number(before[key]) === value)) return;
        const directory = new URL('../backups/', import.meta.url);
        await mkdir(directory, { recursive: true });
        await writeFile(new URL('politica-antes-s3-' + Date.now() + '.json', directory), JSON.stringify(before, null, 2));
        await update('configuracion_archivos', after, 'id_configuracion', before.id_configuracion, connection);
        await registrarHistorial({ user: { id_usuario: null, nombre: 'Configuración S3 autorizada' }, ip: null }, {
            accion: 'actualizar', entidad: 'configuracion_archivos', id: before.id_configuracion,
            descripcion: 'Configuración S3: cuota 30 GiB, archivos 20 MiB, lote 10', antes: before, despues: after,
        }, connection);
    });
    console.log('Preparación MySQL completada. No se ha contactado S3.');
} catch (error) {
    console.error(error.code || error.message);
    process.exitCode = 1;
} finally {
    await db.promise().end();
}
