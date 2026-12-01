import test, { after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import db from '../config/db.js';
import { arbolCarpetas, exigirSinProteccion, resumenEliminacion } from '../helpers/arbolCarpetas.js';
import { eliminar, restaurar, proteger } from '../controllers/carpetasPapeleraController.js';

afterEach(() => mock.restoreAll());
after(() => db.promise().end());
const folder = (id, parent = null, extra = {}) => ({
    id_carpeta: id, nombre: id, sid_carpeta_padre: parent,
    activo: 1, en_purga: 0, protegida: 0, ruta_s3: id + '/', ...extra,
});
const file = (id, parent, extra = {}) => ({
    id_archivo: id, titulo: id, sid_carpeta: parent, sid_categoria: 'CATEGORIA1',
    activo: 1, en_purga: 0, ...extra,
});
const req = (id, body = {}) => ({ params: { id }, body, user: { id_usuario: 'USUARIO001', nombre: 'Prueba' } });
const response = { json() {} };

function database(folders, files) {
    const state = { folders: structuredClone(folders), files: structuredClone(files), history: [], rollback: 0 };
    let backup;
    const connection = {
        query(sql, values, callback) {
            try {
                let rows;
                if (sql.includes('FROM configuracion_archivos')) rows = [{ id_configuracion: 'CFGARCH001' }];
                else if (sql === 'SELECT * FROM carpetas FOR UPDATE') rows = state.folders;
                else if (sql.includes('FROM archivos WHERE sid_carpeta IN')) rows = state.files.filter((row) => values.includes(row.sid_carpeta));
                else if (sql.includes('FROM carpetas WHERE id_carpeta')) rows = state.folders.filter((row) => row.id_carpeta === values[0] && (!sql.includes('activo = 1') || row.activo === 1));
                else if (sql.includes('FROM categorias')) rows = [{ id_categoria: values[0] }];
                else if (sql.startsWith('UPDATE')) {
                    const data = sql.includes('`carpetas`') ? state.folders : state.files;
                    const id = values.at(-1);
                    const row = data.find((item) => (item.id_carpeta ?? item.id_archivo) === id);
                    const fields = [...sql.split(' SET ')[1].split(' WHERE ')[0].matchAll(/`(\w+)` = \?/g)].map((match) => match[1]);
                    fields.forEach((field, index) => { row[field] = values[index]; });
                    rows = { affectedRows: 1 };
                } else if (sql.startsWith('INSERT INTO `historial`')) { state.history.push(values); rows = { affectedRows: 1 }; }
                else throw new Error('SQL no simulado: ' + sql);
                callback(null, structuredClone(rows));
            } catch (error) { callback(error); }
        },
        promise: () => ({
            beginTransaction: async () => { backup = structuredClone(state); },
            commit: async () => {},
            rollback: async () => { Object.assign(state, backup); state.rollback++; },
        }),
        release() {}, destroy() {},
    };
    mock.method(db, 'getConnection', (callback) => callback(null, connection));
    mock.method(db, 'query', () => { throw new Error('Consulta fuera de transacción'); });
    return state;
}

test('protección heredada y descendiente impide borrar o mover incluso desde un ancestro', () => {
    const tree = arbolCarpetas([folder('a'), folder('b', 'a', { protegida: 1 }), folder('c', 'b')]);
    assert.throws(() => exigirSinProteccion(tree, 'a', true), { status: 409 });
    assert.throws(() => exigirSinProteccion(tree, 'c'), { status: 409 });
    assert.throws(() => exigirSinProteccion(tree, 'b'), { status: 409 });
    exigirSinProteccion(tree, null);
});

test('resumen cuenta todos los niveles y detecta sustituciones aunque el total sea igual', () => {
    const tree = arbolCarpetas([folder('a'), folder('b', 'a'), folder('c', 'b')]);
    const first = resumenEliminacion(tree, 'a', [file('x', 'c'), file('old', 'b', { activo: 0 })]);
    assert.equal(first.archivos, 1);
    assert.equal(first.subcarpetas, 2);
    assert.notEqual(first.revision, resumenEliminacion(tree, 'a', [file('y', 'c')]).revision);
});

test('elimina y restaura el lote completo sin recuperar contenido eliminado anteriormente', async () => {
    const state = database([folder('CARPETA001'), folder('CARPETA002', 'CARPETA001')], [file('ARCHIVO001', 'CARPETA002'), file('ANTERIOR01', 'CARPETA002', { activo: 0, lote_eliminacion: 'anterior' })]);
    const revision = resumenEliminacion(arbolCarpetas(state.folders), 'CARPETA001', state.files).revision;
    await eliminar(req('CARPETA001', { revision }), response);
    const batch = state.folders[0].lote_eliminacion;
    assert.ok(batch);
    assert.equal(state.files[0].lote_eliminacion, batch);
    assert.equal(state.folders[1].activo, 0);
    assert.equal(state.files[1].lote_eliminacion, 'anterior');
    await restaurar(req('CARPETA001'), response);
    assert.ok(state.folders.every((row) => row.activo === 1 && row.lote_eliminacion === null));
    assert.equal(state.files[0].activo, 1);
    assert.equal(state.files[1].activo, 0);
    assert.equal(state.history.length, 6);
});

test('confirmación ausente o desactualizada no modifica ningún registro', async () => {
    const state = database([folder('CARPETA001')], []);
    await assert.rejects(eliminar(req('CARPETA001'), response), { status: 409 });
    const revision = resumenEliminacion(arbolCarpetas(state.folders), 'CARPETA001', []).revision;
    state.files.push(file('ARCHIVO001', 'CARPETA001'));
    await assert.rejects(eliminar(req('CARPETA001', { revision }), response), { status: 409 });
    assert.equal(state.folders[0].activo, 1);
    assert.equal(state.files[0].activo, 1);
    assert.equal(state.history.length, 0);
});

test('protección concurrente bloquea una confirmación anterior y se audita explícitamente', async () => {
    const state = database([folder('CARPETA001')], []);
    const revision = resumenEliminacion(arbolCarpetas(state.folders), 'CARPETA001', []).revision;
    await proteger(req('CARPETA001', { protegida: true }), response);
    await assert.rejects(eliminar(req('CARPETA001', { revision }), response), { status: 409 });
    assert.equal(state.folders[0].protegida, 1);
    assert.equal(state.history.length, 1);
    await proteger(req('CARPETA001', { protegida: false }), response);
    assert.equal(state.folders[0].protegida, 0);
    assert.equal(state.history.length, 2);
});

test('no permite proteger contenido en purga ni restaurar un hijo antes de su raíz', async () => {
    const state = database([folder('CARPETA001'), folder('CARPETA002', 'CARPETA001', { activo: 0, en_purga: 1 })], []);
    await assert.rejects(proteger(req('CARPETA001', { protegida: true }), response), { status: 409 });
    state.folders[0].activo = 0;
    state.folders[1].en_purga = 0;
    state.folders[1].raiz_eliminacion = 'CARPETA001';
    await assert.rejects(restaurar(req('CARPETA002'), response));
    assert.equal(state.history.length, 0);
});
