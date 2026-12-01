import test, { after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import db from '../config/db.js';
import { listar } from '../controllers/carpetasController.js';

afterEach(() => mock.restoreAll());
after(() => db.promise().end());

for (const protegida of [undefined, 0, 1]) {
    test(`listar carpetas admite protección ${String(protegida)} sin cambiar la vista`, async () => {
        const visible = { id_carpeta: 'CARPETA001', nombre: 'Contratos' };
        mock.method(db, 'query', (sql, values, callback) => {
            if (sql.includes('`vista_carpetas`')) {
                callback(null, [visible]);
            } else if (sql === 'SELECT * FROM carpetas') {
                callback(null, [{
                    ...visible,
                    ruta_s3: 'privada/',
                    ...(protegida === undefined ? {} : { protegida }),
                }]);
            } else {
                callback(Object.assign(new Error('Columna no disponible'), {
                    code: 'ER_BAD_FIELD_ERROR',
                }));
            }
        });
        let result;
        await listar({ query: {} }, { json: (value) => { result = value; } });
        assert.deepEqual(result, [{ ...visible, protegida: protegida ?? 0 }]);
    });
}

test('listar no oculta errores de conexión', async () => {
    const error = Object.assign(new Error('Conexión perdida'), { code: 'ECONNRESET' });
    mock.method(db, 'query', (sql, values, callback) => callback(error));
    await assert.rejects(listar({ query: {} }, { json() {} }), error);
});
