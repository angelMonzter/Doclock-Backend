import {
    DeleteObjectCommand,
    HeadObjectCommand,
    ListObjectVersionsCommand,
} from '@aws-sdk/client-s3';
import { storage } from '../config/s3.js';

// Solo borra la clave exacta; nunca elimina recursivamente un prefijo de carpeta.
export async function borrarVersionesObjeto(
    key,
    versionId,
    marker = false,
    verificar = false,
) {
    if (!key) throw new Error('Falta la referencia del objeto');
    const { client, bucket } = storage();
    const options = { abortSignal: AbortSignal.timeout(15000) };
    if (marker) {
        // Dos carpetas pueden reutilizar el mismo nombre: conservar otros marcadores.
        if (!versionId)
            throw new Error('Falta la versión del marcador de carpeta');
        await client.send(
            new DeleteObjectCommand({
                Bucket: bucket,
                Key: key,
                VersionId: versionId,
            }),
            options,
        );
        if (verificar) {
            try {
                await client.send(
                    new HeadObjectCommand({
                        Bucket: bucket,
                        Key: key,
                        VersionId: versionId,
                    }),
                    options,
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
        const page = await client.send(
            new ListObjectVersionsCommand({
                Bucket: bucket,
                Prefix: key,
                ...cursor,
            }),
            options,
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
        await client.send(
            new DeleteObjectCommand({
                Bucket: bucket,
                Key: key,
                VersionId: id,
            }),
            options,
        );
    }

    if (verificar) {
        let next = {};
        do {
            const page = await client.send(
                new ListObjectVersionsCommand({
                    Bucket: bucket,
                    Prefix: key,
                    MaxKeys: 1000,
                    ...next,
                }),
                options,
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
