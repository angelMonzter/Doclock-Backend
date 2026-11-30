import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectarTipoCarga, extensionBloqueada, tiposAdicionales } from '../helpers/tiposCarga.js';

test('bloquea código y ejecutables, permite extensiones adicionales verificables', () => {
    for (const ext of ['html', 'css', 'js', 'mjs', 'TS', 'php', 'exe', 'ps1', 'svg']) assert.equal(extensionBloqueada(ext), true);
    for (const ext of Object.keys(tiposAdicionales)) assert.equal(extensionBloqueada(ext), false);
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
            assert.equal((await detectarTipoCarga(path, extension))?.mime, mime);
        }
    } finally { await rm(dir, { recursive: true, force: true }); }
});
