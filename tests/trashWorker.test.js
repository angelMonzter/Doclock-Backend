import test, { after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { S3Client, ListObjectVersionsCommand } from '@aws-sdk/client-s3';
import db from '../config/db.js';
import { procesarSiguiente } from '../helpers/trashWorker.js';
afterEach(() => mock.restoreAll());
after(() => db.promise().end());
function setup({ state = 'pendiente', fail = false, acquired = 1 } = {}) {
    const calls = [];
    const detail = { id: 'FILE000001', kind: 'archivos' };
    const job = { id: 'job', usuario: 'USUARIO001' };
    const result = {
        state,
        removed: false,
        committed: false,
        rolledBack: false,
    };
    function response(sql, values) {
        calls.push(sql);
        if (sql.includes('FROM papelera_operaciones')) return [job];
        if (sql.includes('SELECT * FROM papelera_operacion_items'))
            return [
                {
                    clave: 'archivos:FILE000001',
                    detalle: JSON.stringify(detail),
                    estado: result.state,
                },
            ];
        if (sql.includes("SET estado = 'eliminando'"))
            result.state = 'eliminando';
        if (sql.includes("SET estado = 'eliminado'")) {
            assert.equal(result.removed, true);
            result.state = 'eliminado';
        }
        if (sql.includes("SET estado = 'error'")) result.state = 'error';
        if (sql.includes('FROM configuracion_archivos'))
            return [{ id_configuracion: 'CONFIG0001' }];
        if (sql.includes('FROM usuarios u JOIN roles'))
            return [
                {
                    id_usuario: job.usuario,
                    nombre: 'Admin',
                    puede_ver_archivos: 1,
                    puede_vaciar_papelera: 1,
                },
            ];
        if (sql.includes('SELECT * FROM archivos WHERE'))
            return [{ id_archivo: detail.id, en_purga: 1, sid_carpeta: null }];
        if (sql === 'SELECT * FROM carpetas FOR UPDATE') return [];
        if (sql.includes('SELECT * FROM archivos_versiones'))
            return [{ ruta_s3: 'file.pdf', s3_version_id: 'v1' }];
        if (sql.startsWith('DELETE FROM `archivos`')) result.removed = true;
        return { affectedRows: 1 };
    }
    const connection = {
        query(sql, values, callback) {
            try {
                callback(null, response(sql, values));
            } catch (error) {
                callback(error);
            }
        },
        promise: () => ({
            beginTransaction: async () => {},
            commit: async () => {
                result.committed = true;
            },
            rollback: async () => {
                result.rolledBack = true;
            },
        }),
        release() {},
        destroy() {},
    };
    mock.method(db, 'getConnection', (callback) => callback(null, connection));
    mock.method(db, 'query', connection.query);
    mock.method(db, 'promise', () => ({
        getConnection: async () => ({
            query: async (sql) => [[{ acquired }]],
            release() {},
        }),
    }));
    let listed = 0;
    process.env.S3_BUCKET = 'test-only';
    mock.method(S3Client.prototype, 'send', async (command) => {
        assert.equal(result.state, 'eliminando');
        if (fail)
            throw Object.assign(new Error('denied'), { name: 'AccessDenied' });
        if (command instanceof ListObjectVersionsCommand)
            return listed++
                ? {}
                : { Versions: [{ Key: 'file.pdf', VersionId: 'v1' }] };
        return {};
    });
    return { result, calls };
}
for (const state of ['pendiente', 'eliminando']) {
    test(`worker confirma S3 y transacción antes de terminar; recupera ${state}`, async () => {
        const { result } = setup({ state });
        await procesarSiguiente();
        assert.equal(result.state, 'eliminado');
        assert.equal(result.committed, true);
    });
}
test('fallo S3 conserva datos y marca error para reintento explícito', async () => {
    const { result } = setup({ fail: true });
    await procesarSiguiente();
    assert.equal(result.state, 'error');
    assert.equal(result.removed, false);
    assert.equal(result.rolledBack, true);
});
test('otro worker con el bloqueo evita iniciar una segunda limpieza', async () => {
    const { calls } = setup({ acquired: 0 });
    await procesarSiguiente();
    assert.equal(calls.length, 0);
});
