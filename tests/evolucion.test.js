import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { limiteArchivo, validarLimiteRol } from '../helpers/politicaCarga.js';
import { autorizarDesactivacion } from '../helpers/permisosEliminacion.js';
import { rangoEstadisticas } from '../controllers/estadisticasController.js';
import { subirArchivoS3 } from '../helpers/subidaS3.js';
import { idCarga, expirationTime } from '../helpers/cargasReanudables.js';

test('El límite efectivo combina rol, configuración y servidor sin confundir GB con cuota', () => {
    const original = process.env.UPLOAD_MAX_BYTES;
    process.env.UPLOAD_MAX_BYTES = '3000000000';
    try {
        assert.equal(limiteArchivo({ tamano_maximo_bytes: 3e9 }, { maximo_archivo_bytes: 1e9 }), 1e9);
        assert.equal(limiteArchivo({ tamano_maximo_bytes: 100 }, { maximo_archivo_bytes: 3e9 }), 100);
        assert.equal(limiteArchivo({ tamano_maximo_bytes: 4e9 }), 3e9);
        for (const limit of [100e6, 1e9, 2e9, 3e9]) assert.equal(validarLimiteRol(limit), limit);
        assert.equal(limiteArchivo({ tamano_maximo_bytes: 3e9 }, { maximo_archivo_bytes: 100e6 }), 100e6);
        assert.equal(limiteArchivo({ tamano_maximo_bytes: 3e9 }, { maximo_archivo_bytes: 3e9 }), 3e9);
        assert.equal(validarLimiteRol(null), null);
        assert.throws(() => validarLimiteRol(4e9), { status: 400 });
    } finally {
        if (original === undefined) delete process.env.UPLOAD_MAX_BYTES;
        else process.env.UPLOAD_MAX_BYTES = original;
    }
});
test('Gestionar no autoriza desactivar por PATCH; reactivar conserva permiso de gestión', () => {
    assert.throws(
        () =>
            autorizarDesactivacion({ user: { puede_gestionar_usuarios: 1 } }, 'usuarios', { activo: 1 }, { activo: 0 }),
        { status: 403 },
    );
    assert.doesNotThrow(() =>
        autorizarDesactivacion({ user: { puede_eliminar_archivos: 1 } }, 'usuarios', { activo: 1 }, { activo: 0 }),
    );
    assert.doesNotThrow(() => autorizarDesactivacion({ user: {} }, 'usuarios', { activo: 0 }, { activo: 1 }));
});
test('Estadísticas usan rangos inclusivos de días UTC y rechazan inversión, fechas imposibles y exceso', () => {
    assert.deepEqual(rangoEstadisticas({ from: '2026-11-25', to: '2026-11-25' }), {
        start: '2026-11-25 00:00:00',
        end: '2026-11-26 00:00:00',
        previous: '2026-11-24 00:00:00',
    });
    for (const params of [
        { from: '2026-02-30', to: '2026-03-01' },
        { from: '2026-11-26', to: '2026-11-25' },
        { from: '2020-01-01', to: '2026-11-25' },
    ])
        assert.throws(() => rangoEstadisticas(params), { status: 400 });
});
test('Rutas de temporales rechazan traversal y caducidad interpreta SQL como UTC', () => {
    assert.throws(() => idCarga('../../secret'), { status: 400 });
    assert.equal(expirationTime('2026-11-25 12:00:00'), Date.parse('2026-11-25T12:00:00Z'));
});
test('S3 divide el archivo con memoria acotada y aborta multipart cuando falla una parte', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'documentos-s3-test-'));
    const path = join(directory, 'large.pdf');
    await writeFile(path, Buffer.alloc(17 * 1024 * 1024, 42));
    try {
        const commands = [];
        const client = {
            send: async (command) => {
                commands.push(command);
                return { UploadId: 'upload', ETag: 'etag', VersionId: 'version' };
            },
        };
        const result = await subirArchivoS3(
            client,
            'bucket',
            'key',
            { path, size: 17 * 1024 * 1024 },
            'application/pdf',
        );
        assert.equal(result.VersionId, 'version');
        const parts = commands.filter((c) => c.constructor.name === 'UploadPartCommand');
        assert.deepEqual(
            parts.map((c) => c.input.Body.length),
            [16 * 1024 * 1024, 1024 * 1024],
        );
        const failed = [];
        await assert.rejects(
            subirArchivoS3(
                {
                    send: async (command) => {
                        failed.push(command.constructor.name);
                        if (command.constructor.name === 'UploadPartCommand') throw new Error('offline');
                        return { UploadId: 'upload' };
                    },
                },
                'bucket',
                'key',
                { path, size: 17 * 1024 * 1024 },
                'application/pdf',
            ),
            /offline/,
        );
        assert.equal(failed.at(-1), 'AbortMultipartUploadCommand');
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
