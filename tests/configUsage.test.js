import test, { after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import db from '../config/db.js';
import { usoArchivos } from '../controllers/configuracionController.js';

afterEach(() => mock.restoreAll());
after(async () => db.promise().end());

test('El uso incluye todas las versiones y respeta los límites de servidor', async () => {
    const statements = [];
    mock.method(db, 'query', (sql, values, callback) => {
        statements.push(sql);
        callback(null, sql.includes('configuracion_archivos') ? [{
            tamano_maximo_bytes: 999999999,
            archivos_maximos_por_carga: 40,
            almacenamiento_maximo_bytes: 1000000000,
        }] : [{ bytes: '987654' }]);
    });
    let result;
    await usoArchivos({}, { json: (data) => { result = data; } });
    assert.equal(result.bytes_utilizados, '987654');
    assert.equal(result.archivos_maximos_efectivos, 20);
    assert.equal(result.tamano_maximo_efectivo_bytes, Math.min(999999999, Number(process.env.UPLOAD_MAX_BYTES || 52428800)));
    assert.equal(result.almacenamiento_maximo_bytes, 1000000000);
    assert.ok(statements.includes('SELECT COALESCE(SUM(tamano_bytes), 0) AS bytes FROM archivos_versiones'));
});

test('Una capacidad sin límite se conserva y un repositorio vacío devuelve cero', async () => {
    mock.method(db, 'query', (sql, values, callback) => {
        callback(null, sql.includes('configuracion_archivos') ? [{
            tamano_maximo_bytes: 100,
            archivos_maximos_por_carga: 2,
            almacenamiento_maximo_bytes: null,
        }] : [{ bytes: 0 }]);
    });
    let result;
    await usoArchivos({}, { json: (data) => { result = data; } });
    assert.equal(result.almacenamiento_maximo_bytes, null);
    assert.equal(result.bytes_utilizados, 0);
    assert.equal(result.archivos_maximos_efectivos, 2);
});

test('Sin configuración no se devuelve una política ficticia', async () => {
    mock.method(db, 'query', (sql, values, callback) => callback(null, []));
    await assert.rejects(usoArchivos({}, {}), { status: 404 });
});
