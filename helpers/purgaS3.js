import {
    DeleteObjectCommand,
    ListObjectVersionsCommand,
} from '@aws-sdk/client-s3';
import { storage } from '../config/s3.js';

// Solo borra la clave exacta; nunca elimina recursivamente un prefijo de carpeta.
export async function borrarVersionesObjeto(key, versionId, marker = false) {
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
}
