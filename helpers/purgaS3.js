import {
    DeleteObjectCommand,
    HeadObjectCommand,
    ListObjectVersionsCommand,
} from '@aws-sdk/client-s3';
import { storage } from '../config/s3.js';
import { diagnosticoPapelera, senalPapelera } from './diagnosticoPapelera.js';

// Solo borra la clave exacta; nunca elimina recursivamente un prefijo de carpeta.
export async function borrarVersionesObjeto(
    key,
    versionId,
    marker = false,
    verificar = false,
) {
    if (!key) throw new Error('Falta la referencia del objeto');
    const { client, bucket } = storage();
    const send = async (command, etapa) => {
        const started = Date.now();
        const signal = senalPapelera();
        const timeout = AbortSignal.timeout(15000);
        const datos = { bucket, clave: key, version: command.input.VersionId };
        diagnosticoPapelera(etapa + ':inicio', datos);
        try {
            const result = await client.send(command, {
                abortSignal: signal
                    ? AbortSignal.any([signal, timeout])
                    : timeout,
            });
            diagnosticoPapelera(etapa + ':ok', {
                ...datos,
                duracionMs: Date.now() - started,
                requestId: result.$metadata?.requestId,
            });
            return result;
        } catch (error) {
            if (
                command instanceof HeadObjectCommand &&
                error.$metadata?.httpStatusCode === 404
            ) {
                diagnosticoPapelera(etapa + ':ausente', {
                    ...datos,
                    requestId: error.$metadata?.requestId,
                });
                throw error;
            }
            diagnosticoPapelera(etapa + ':error', datos, error);
            throw error;
        }
    };
    if (marker) {
        // Dos carpetas pueden reutilizar el mismo nombre: conservar otros marcadores.
        if (!versionId)
            throw new Error('Falta la versión del marcador de carpeta');
        await send(
            new DeleteObjectCommand({
                Bucket: bucket,
                Key: key,
                VersionId: versionId,
            }),
            's3:eliminar-marcador',
        );
        if (verificar) {
            try {
                await send(
                    new HeadObjectCommand({
                        Bucket: bucket,
                        Key: key,
                        VersionId: versionId,
                    }),
                    's3:verificar-marcador',
                );
                throw new Error('La versión del marcador continúa en S3');
            } catch (error) {
                if (error.$metadata?.httpStatusCode !== 404) throw error;
            }
        }
        return;
    }
    let cursor = {};
    const versions = [];
    do {
        const page = await send(
            new ListObjectVersionsCommand({
                Bucket: bucket,
                Prefix: key,
                ...cursor,
            }),
            's3:listar-versiones',
        );
        for (const item of [
            ...(page.Versions ?? []),
            ...(page.DeleteMarkers ?? []),
        ]) {
            if (item.Key === key && item.VersionId)
                versions.push(item.VersionId);
        }
        if (!page.IsTruncated) break;
        if (!page.NextKeyMarker)
            throw new Error('Respuesta de versiones incompleta');
        cursor = {
            KeyMarker: page.NextKeyMarker,
            VersionIdMarker: page.NextVersionIdMarker,
        };
    } while (true);
    // Incluir la referencia guardada también permite reintentos idempotentes.
    if (versionId) versions.push(versionId);
    for (const id of new Set(versions)) {
        await send(
            new DeleteObjectCommand({
                Bucket: bucket,
                Key: key,
                VersionId: id,
            }),
            's3:eliminar-version',
        );
    }

    if (verificar) {
        let next = {};
        do {
            const page = await send(
                new ListObjectVersionsCommand({
                    Bucket: bucket,
                    Prefix: key,
                    MaxKeys: 1000,
                    ...next,
                }),
                's3:verificar-eliminacion',
            );
            if (
                [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])].some(
                    (item) => item.Key === key,
                )
            ) {
                throw new Error('La clave conserva versiones en S3');
            }
            if (!page.IsTruncated) break;
            if (!page.NextKeyMarker)
                throw new Error('No se pudo confirmar la limpieza completa');
            next = {
                KeyMarker: page.NextKeyMarker,
                VersionIdMarker: page.NextVersionIdMarker,
            };
        } while (true);
    }
}
