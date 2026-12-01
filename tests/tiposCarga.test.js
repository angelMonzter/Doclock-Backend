import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    detectarTipoCarga,
    extensionBloqueada,
    tiposAdicionales,
    extensionCarga,
    tipoCargaPermitido,
} from '../helpers/tiposCarga.js';

test('bloquea código y ejecutables, permite extensiones adicionales verificables', () => {
    for (const ext of [
        'html',
        'css',
        'js',
        'mjs',
        'TS',
        'php',
        'exe',
        'ps1',
        'j',
    ])
        assert.equal(extensionBloqueada(ext), true);
    for (const ext of Object.keys(tiposAdicionales))
        assert.equal(extensionBloqueada(ext), false);
});
test('CAD exige cabeceras propias y rechaza HTML renombrado', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cad-upload-'));
    try {
        const path = join(dir, 'sample');
        for (const [extension, content, mime] of [
            ['dwg', 'AC1032' + '\0'.repeat(64), 'image/vnd.dwg'],
            ['dxf', '0\r\nSECTION\r\n2\r\nHEADER\r\n', 'image/vnd.dxf'],
            ['dxf', 'AutoCAD Binary DXF\r\n\x1a\0', 'image/vnd.dxf'],
            ['dwg', '<html><script>alert(1)</script></html>', undefined],
            ['dxf', '<html>bad</html>', undefined],
        ]) {
            await writeFile(path, content);
            assert.equal(
                (await detectarTipoCarga(path, extension))?.mime,
                mime,
            );
        }
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('política abierta permite diseño y comprimidos y bloquea nombres engañosos', () => {
    for (const ext of [
        'zip',
        'rar',
        '7z',
        'ai',
        'psd',
        'svg',
        'xml',
        'nuevo',
    ]) {
        assert.equal(extensionCarga('documento.' + ext.toUpperCase()), ext);
    }
    assert.equal(extensionCarga('README'), 'dat');
    for (const name of [
        'a.exe.pdf',
        'a.JS',
        'a.php. ',
        '../a.zip',
        'a.js:datos',
    ]) {
        assert.throws(() => extensionCarga(name));
    }
});

test('contenido desconocido se descarga como binario; ejecutables y scripts renombrados se rechazan', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'open-formats-'));
    try {
        const path = join(dir, 'sample');
        for (const ext of ['ai', 'psd', 'svg', 'xml', 'nuevo']) {
            await writeFile(path, 'Contenido de formato especializado');
            assert.deepEqual(
                await tipoCargaPermitido(path, 'documento.' + ext),
                {
                    extension: ext,
                    mime: 'application/octet-stream',
                },
            );
        }
        for (const content of [
            'MZ' + 'x'.repeat(100),
            '<html>bad</html>',
            '<?php echo 1;',
            '#!/bin/sh',
        ]) {
            await writeFile(path, content);
            await assert.rejects(
                tipoCargaPermitido(path, 'renombrado.zip'),
                /no permitido/,
            );
        }
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});
