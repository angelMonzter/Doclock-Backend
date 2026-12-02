import { readFile } from 'node:fs/promises';
import db from '../config/db.js';
try {
    const sql = await readFile(
        new URL('../schema/papelera_operaciones.sql', import.meta.url),
        'utf8',
    );
    if (!process.argv.includes('--apply'))
        console.log(
            'Migración aditiva preparada. Usa --apply después de respaldar la base y detener escrituras.',
        );
    else {
        for (const statement of sql
            .replace(/^\uFEFF/, '')
            .split(';')
            .map((s) => s.trim())
            .filter(Boolean))
            await db.promise().query(statement);
        console.log(
            'Tablas de operaciones de papelera verificadas. Inicia el worker separado.',
        );
    }
} finally {
    await db.promise().end();
}
