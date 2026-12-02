import test, { after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
    S3Client,
    ListObjectVersionsCommand,
    DeleteObjectCommand,
    HeadObjectCommand,
} from '@aws-sdk/client-s3';
import { borrarVersionesObjeto } from '../helpers/purgaS3.js';
import db from '../config/db.js';

afterEach(() => mock.restoreAll());
after(async () => db.promise().end());

test('Recorre versiones y marcadores sin borrar claves vecinas con el mismo prefijo', async () => {
    process.env.S3_BUCKET = 'test-only';
    const calls = [];
    mock.method(S3Client.prototype, 'send', async (command) => {
        calls.push(command);
        if (!(command instanceof ListObjectVersionsCommand)) return {};
        if (!command.input.KeyMarker)
            return {
                Versions: [
                    { Key: 'a.pdf', VersionId: 'v1' },
                    { Key: 'a.pdf.backup', VersionId: 'neighbor' },
                ],
                IsTruncated: true,
                NextKeyMarker: 'a.pdf',
                NextVersionIdMarker: 'v1',
            };
        return {
            Versions: [{ Key: 'a.pdf', VersionId: 'v2' }],
            DeleteMarkers: [{ Key: 'a.pdf', VersionId: 'marker' }],
        };
    });
    await borrarVersionesObjeto('a.pdf', 'v1');
    assert.deepEqual(
        calls
            .filter((call) => call instanceof DeleteObjectCommand)
            .map((call) => call.input.VersionId),
        ['v1', 'v2', 'marker'],
    );
    assert.equal(calls[1].input.VersionIdMarker, 'v1');
});

test('Una carpeta borra solo su marcador registrado y nunca su contenido', async () => {
    process.env.S3_BUCKET = 'test-only';
    const calls = [];
    mock.method(S3Client.prototype, 'send', async (command) => {
        calls.push(command);
        return {};
    });
    await borrarVersionesObjeto('Cotizaciones/', 'folder-version', true);
    assert.equal(calls.length, 1);
    assert.ok(calls[0] instanceof DeleteObjectCommand);
    assert.equal(calls[0].input.VersionId, 'folder-version');
    await assert.rejects(borrarVersionesObjeto('Cotizaciones/', null, true));
    assert.equal(calls.length, 1);
});

test('solo confirma un marcador cuando S3 responde 404 a su versión exacta', async () => {
    process.env.S3_BUCKET = 'test-only';
    mock.method(S3Client.prototype, 'send', async (command) => {
        if (command instanceof HeadObjectCommand)
            throw { $metadata: { httpStatusCode: 404 } };
        return {};
    });
    await borrarVersionesObjeto('Carpeta/', 'v1', true, true);
    mock.restoreAll();
    mock.method(S3Client.prototype, 'send', async (command) => {
        if (command instanceof HeadObjectCommand)
            throw { $metadata: { httpStatusCode: 403 } };
        return {};
    });
    await assert.rejects(borrarVersionesObjeto('Carpeta/', 'v1', true, true));
});

test('no confirma un archivo si quedan versiones después de eliminar', async () => {
    process.env.S3_BUCKET = 'test-only';
    mock.method(S3Client.prototype, 'send', async (command) => {
        if (command instanceof ListObjectVersionsCommand)
            return { Versions: [{ Key: 'file', VersionId: 'v1' }] };
        return {};
    });
    await assert.rejects(
        borrarVersionesObjeto('file', 'v1', false, true),
        /conserva versiones/,
    );
});
