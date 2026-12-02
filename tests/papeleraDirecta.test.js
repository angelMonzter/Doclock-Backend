import test, { after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
    S3Client,
    ListObjectVersionsCommand,
    DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import db from '../config/db.js';
import { confirmar } from '../controllers/papeleraOperacionesController.js';
import { planPapelera } from '../helpers/planPapelera.js';

afterEach(() => mock.restoreAll());
after(() => db.promise().end());
const id = '11111111-1111-1111-1111-111111111111';

function setup({
    failAt,
    acquired = 1,
    interrupted = false,
    twoFiles = false,
} = {}) {
    const file = {
        id_archivo: 'FILE000001',
        titulo: 'Prueba',
        activo: 0,
        en_purga: 0,
        sid_carpeta: null,
        bytes: 1,
        versions: 1,
    };
    const files = twoFiles
        ? [file, { ...file, id_archivo: 'FILE000002' }]
        : [file];
    const operation = {
        id,
        estado: 'preparada',
        usuario: 'USUARIO001',
        seleccion: null,
        revision: planPapelera([], files).revision,
    };
    let item = {
        clave: 'archivos:FILE000001',
        estado: 'pendiente',
        detalle: { id: file.id_archivo, kind: 'archivos' },
    };
    const items = twoFiles
        ? [
              item,
              {
                  ...item,
                  clave: 'archivos:FILE000002',
                  detalle: { id: 'FILE000002', kind: 'archivos' },
              },
          ]
        : [item];
    const result = {
        removed: false,
        versionRemoved: false,
        released: false,
        commits: 0,
        responses: 0,
        oldClosed: false,
        removedFiles: [],
    };
    const logs = [];
    mock.method(console, 'info', (...args) => logs.push(JSON.parse(args[1])));
    mock.method(console, 'error', (...args) => logs.push(JSON.parse(args[1])));
    function responder(sql, values) {
        if (sql.includes('papelera_operaciones WHERE id')) return [operation];
        if (
            sql ===
            "SELECT id FROM papelera_operaciones WHERE estado = 'procesando'"
        )
            return interrupted ? [{ id: 'old' }] : [];
        if (sql.includes("estado = 'procesando' LIMIT")) return [];
        if (sql.includes('SELECT * FROM papelera_operaciones'))
            return operation.estado === 'procesando' ? [operation] : [];
        if (sql.includes('SELECT * FROM papelera_operacion_items')) {
            const pending = items.find((row) =>
                ['pendiente', 'eliminando'].includes(row.estado),
            );
            if (pending) item = pending;
            return pending ? [pending] : [];
        }
        if (sql.includes('FROM configuracion_archivos')) return [{}];
        if (sql.startsWith('SELECT c.*')) return [];
        if (sql.startsWith('SELECT a.*')) return files;
        if (sql.includes('FROM usuarios u'))
            return [
                {
                    id_usuario: 'USUARIO001',
                    nombre: 'Prueba',
                    puede_ver_archivos: 1,
                    puede_vaciar_papelera: 1,
                },
            ];
        if (sql.includes('SELECT * FROM archivos WHERE'))
            return files.filter((row) => row.id_archivo === values[0]);
        if (sql.includes('SELECT * FROM carpetas')) return [];
        if (sql.includes('SELECT * FROM archivos_versiones'))
            return [
                {
                    ruta_s3:
                        values[0] === 'FILE000002'
                            ? 'documentos/segunda.txt'
                            : 'documentos/prueba.txt',
                    s3_version_id: 'v1',
                },
            ];
        if (sql.startsWith('UPDATE `archivos`'))
            files.find((row) => row.id_archivo === values[1]).en_purga = 1;
        if (sql.startsWith('UPDATE `papelera_operaciones`'))
            operation.estado = values[0];
        if (sql.includes("SET estado = 'eliminando'"))
            item.estado = 'eliminando';
        if (sql.includes("SET estado = 'eliminado'")) item.estado = 'eliminado';
        if (sql.includes("SET estado = 'error'")) {
            if (values[1] === 'old') result.oldClosed = true;
            else if (sql.includes("IN ('pendiente','eliminando')"))
                items
                    .filter((row) =>
                        ['pendiente', 'eliminando'].includes(row.estado),
                    )
                    .forEach((row) => {
                        row.estado = 'error';
                    });
            else if (item.estado !== 'eliminado') item.estado = 'error';
        }
        if (sql.startsWith('UPDATE papelera_operaciones SET')) {
            if (
                values[0] === id &&
                (!sql.includes('NOT EXISTS') ||
                    !items.some((row) =>
                        ['pendiente', 'eliminando'].includes(row.estado),
                    ))
            )
                operation.estado = 'terminada';
        }
        if (sql.startsWith('DELETE FROM archivos_versiones'))
            result.versionRemoved = true;
        if (sql.startsWith('DELETE FROM `archivos`')) {
            result.removed = true;
            result.removedFiles.push(values[0]);
        }
        return { affectedRows: 1 };
    }
    let snapshot;
    const connection = {
        query(sql, values, cb) {
            try {
                cb(null, responder(sql, values));
            } catch (e) {
                cb(e);
            }
        },
        promise: () => ({
            beginTransaction: async () => {
                snapshot = {
                    removed: result.removed,
                    versionRemoved: result.versionRemoved,
                    state: item.estado,
                    removedFiles: [...result.removedFiles],
                };
            },
            commit: async () => {
                result.commits++;
            },
            rollback: async () => {
                result.removed = snapshot.removed;
                result.versionRemoved = snapshot.versionRemoved;
                item.estado = snapshot.state;
                result.removedFiles = snapshot.removedFiles;
            },
        }),
        release() {},
        destroy() {},
    };
    mock.method(db, 'query', connection.query);
    mock.method(db, 'getConnection', (cb) => cb(null, connection));
    mock.method(db, 'promise', () => ({
        getConnection: async () => ({
            query: async () => [[{ acquired }]],
            release: () => {
                result.released = true;
            },
        }),
    }));
    const listCounts = new Map();
    const commands = [];
    process.env.S3_BUCKET = 'test-only';
    mock.method(S3Client.prototype, 'send', async (command) => {
        commands.push(command);
        const key = command.input.Key || command.input.Prefix;
        if (command instanceof ListObjectVersionsCommand)
            listCounts.set(key, (listCounts.get(key) || 0) + 1);
        const stage =
            command instanceof DeleteObjectCommand
                ? 'delete'
                : listCounts.get(key) === 1
                  ? 'list'
                  : 'verify';
        if (stage === failAt && (!twoFiles || key === 'documentos/segunda.txt'))
            throw Object.assign(new Error('Denied by test policy'), {
                name: 'AccessDenied',
                $metadata: { requestId: 'aws-test', httpStatusCode: 403 },
            });
        return command instanceof ListObjectVersionsCommand && stage === 'list'
            ? { Versions: [{ Key: key, VersionId: 'v1' }] }
            : {};
    });
    const run = () =>
        confirmar(
            { params: { id }, user: { id_usuario: 'USUARIO001' } },
            {
                json() {
                    assert.equal(operation.estado, 'terminada');
                    result.responses++;
                },
            },
        );
    return { result, item, items, operation, commands, logs, run };
}

test('primera confirmación borra una versión, confirma BD y responde terminada sin worker', async () => {
    const fixture = setup();
    await fixture.run();
    assert.equal(fixture.item.estado, 'eliminado');
    assert.equal(fixture.result.removed, true);
    assert.equal(fixture.result.versionRemoved, true);
    assert.equal(fixture.result.responses, 1);
    assert.equal(fixture.result.released, true);
    assert.equal(
        fixture.commands.filter((c) => c instanceof DeleteObjectCommand).length,
        1,
    );
    await fixture.run();
    assert.equal(fixture.commands.length, 3, 'confirmar otra vez no repite S3');
});

for (const failAt of ['list', 'delete', 'verify']) {
    test(`fallo de ${failAt} cierra solicitud, conserva BD y registra detalle AWS sin reintento automático`, async () => {
        const fixture = setup({ failAt });
        await fixture.run();
        assert.equal(fixture.item.estado, 'error');
        assert.equal(fixture.operation.estado, 'terminada');
        assert.equal(fixture.result.removed, false);
        assert.equal(fixture.result.versionRemoved, false);
        const error = fixture.logs.find((log) => log.requestId === 'aws-test');
        assert.equal(error.operacion, id);
        assert.equal(error.elemento, 'archivos:FILE000001');
        assert.equal(error.clave, 'documentos/prueba.txt');
        assert.equal(error.codigo, 'AccessDenied');
        assert.equal(
            fixture.commands.length,
            { list: 1, delete: 2, verify: 3 }[failAt],
        );
    });
}

test('bloqueo ocupado rechaza otra confirmación sin tocar S3', async () => {
    const fixture = setup({ acquired: 0 });
    await assert.rejects(fixture.run(), { status: 409 });
    assert.equal(fixture.commands.length, 0);
    assert.equal(fixture.result.released, true);
});

test('operación antigua interrumpida se cierra antes de una nueva confirmación', async () => {
    const fixture = setup({ interrupted: true });
    await fixture.run();
    assert.equal(fixture.result.oldClosed, true);
    assert.equal(fixture.item.estado, 'eliminado');
});

test('presupuesto agotado cierra los pendientes como error sin iniciar S3', async () => {
    const fixture = setup();
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    mock.method(AbortSignal, 'timeout', (ms) =>
        ms === 45000 ? AbortSignal.abort() : timeout(ms),
    );
    await fixture.run();
    assert.equal(fixture.item.estado, 'error');
    assert.equal(fixture.commands.length, 0);
    assert.equal(fixture.result.removed, false);
    assert.equal(fixture.operation.estado, 'terminada');
});

test('vaciar conserva el éxito del primer archivo cuando el segundo falla y cierra todo el lote', async () => {
    const fixture = setup({ twoFiles: true, failAt: 'delete' });
    await fixture.run();
    assert.deepEqual(
        fixture.items.map((row) => row.estado),
        ['eliminado', 'error'],
    );
    assert.deepEqual(fixture.result.removedFiles, ['FILE000001']);
    assert.equal(fixture.operation.estado, 'terminada');
    assert.equal(fixture.result.responses, 1);
});
