import test, { after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import db from '../config/db.js';
import {
    confirmar,
    estado,
    reintentar,
} from '../controllers/papeleraOperacionesController.js';
afterEach(() => mock.restoreAll());
after(() => db.promise().end());
const id = '11111111-1111-1111-1111-111111111111';
const req = { params: { id }, query: {}, user: { id_usuario: 'USUARIO001' } };
function database(responder) {
    const calls = [];
    const connection = {
        query(sql, values, cb) {
            calls.push({ sql, values });
            try {
                cb(null, responder(sql, values));
            } catch (error) {
                cb(error);
            }
        },
        promise: () => ({
            beginTransaction: async () => {},
            commit: async () => {},
            rollback: async () => {},
        }),
        release() {},
        destroy() {},
    };
    mock.method(db, 'query', connection.query);
    mock.method(db, 'getConnection', (cb) => cb(null, connection));
    mock.method(db, 'promise', () => ({
        getConnection: async () => ({
            query: async () => [[{ acquired: 1 }]],
            release() {},
        }),
    }));
    return calls;
}
test('confirmar dos veces no vuelve a marcar elementos de una operación iniciada', async () => {
    const calls = database((sql) =>
        sql.includes('papelera_operaciones WHERE id')
            ? [{ id, estado: 'procesando' }]
            : sql.includes('FROM configuracion_archivos')
              ? [{}]
              : [],
    );
    await confirmar(req, { json() {} });
    assert.equal(
        calls.some(({ sql }) => /^(UPDATE|INSERT)/.test(sql)),
        false,
    );
});
test('resumen obsoleto no inicia eliminación ni marca datos', async () => {
    const calls = database((sql) => {
        if (sql.includes('papelera_operaciones WHERE id'))
            return [
                {
                    id,
                    estado: 'preparada',
                    revision: 'obsoleta',
                    seleccion: null,
                },
            ];
        if (sql.includes('FROM configuracion_archivos')) return [{}];
        return [];
    });
    await assert.rejects(confirmar(req, { json() {} }), { status: 409 });
    assert.equal(
        calls.some(({ sql }) => /^(UPDATE|INSERT)/.test(sql)),
        false,
    );
});
test('estado y reintento no permiten acceder a operaciones de otro usuario', async () => {
    const calls = database((sql) =>
        sql.includes('FROM configuracion_archivos') ? [{}] : [],
    );
    await assert.rejects(estado(req, { json() {} }), { status: 404 });
    await assert.rejects(reintentar(req, { json() {} }), { status: 404 });
    for (const call of calls.filter(({ sql }) =>
        sql.includes('papelera_operaciones WHERE id'),
    ))
        assert.deepEqual(call.values, [id, req.user.id_usuario]);
});
test('el reintento solo modifica fallidos de la operación original', async () => {
    const calls = database((sql) => {
        if (sql.includes('papelera_operaciones WHERE id'))
            return [{ id, estado: 'terminada' }];
        if (sql.includes("estado = 'procesando' LIMIT")) return [];
        if (sql.startsWith('SELECT') && !sql.includes('configuracion_archivos'))
            return [];
        return [{}];
    });
    await reintentar(req, { json() {} });
    const changed = calls.find(({ sql }) =>
        sql.includes('UPDATE papelera_operacion_items'),
    );
    assert.match(changed.sql, /estado = 'error'/);
    assert.deepEqual(changed.values, [id]);
    assert.equal(
        calls.some(({ sql }) => sql.includes('UPDATE `archivos`')),
        false,
    );
});
