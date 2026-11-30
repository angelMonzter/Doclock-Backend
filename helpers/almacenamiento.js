import { PutObjectCommand, DeleteObjectCommand, GetObjectCommand, CopyObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { storage } from '../config/s3.js';
import { subirArchivoS3 } from './subidaS3.js';

//code mode S3: conservar VersionId permite deshacer una carga sin crear marcadores.
export const subirObjeto = async (key, buffer, mime) => {
    const { client, bucket } = storage();
    const result = buffer?.path
        ? await subirArchivoS3(client, bucket, key, buffer, mime)
        : await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: buffer, ContentType: mime }));
    return result.VersionId || null;
};

export const eliminarObjeto = async (key, versionId) => {
    const { client, bucket } = storage();
    await client.send(
        new DeleteObjectCommand({ Bucket: bucket, Key: key, ...(versionId ? { VersionId: versionId } : {}) }),
    );
};

export const urlDescarga = async (key, nombre, versionId) => {
    const { client, bucket } = storage();
    const encodedName = encodeURIComponent(nombre).replace(/['()*]/g, (char) => '%' + char.charCodeAt(0).toString(16));
    return getSignedUrl(
        client,
        new GetObjectCommand({
            Bucket: bucket,
            Key: key,
            ...(versionId ? { VersionId: versionId } : {}),
            ResponseContentDisposition: "attachment; filename*=UTF-8''" + encodedName,
        }),
        { expiresIn: 300 },
    );
};

export const copiarObjeto = async (source, destination, versionId) => {
    const { client, bucket } = storage();
    const suffix = versionId ? '?versionId=' + encodeURIComponent(versionId) : '';
    const result = await client.send(
        new CopyObjectCommand({
            Bucket: bucket,
            Key: destination,
            CopySource: encodeURIComponent(bucket + '/' + source) + suffix,
        }),
    );
    return result.VersionId || null;
};
