import { open, readFile } from 'node:fs/promises';
import {
    PutObjectCommand,
    CreateMultipartUploadCommand,
    UploadPartCommand,
    CompleteMultipartUploadCommand,
    AbortMultipartUploadCommand,
} from '@aws-sdk/client-s3';

// Memoria acotada a una parte. Los buffers permiten al SDK reintentar sin releer un stream consumido.
export async function subirArchivoS3(client, Bucket, Key, file, ContentType) {
    const partSize = 16 * 1024 * 1024;
    if (file.size <= partSize) {
        return client.send(new PutObjectCommand({ Bucket, Key, ContentType, Body: await readFile(file.path) }));
    }
    const handle = await open(file.path, 'r');
    let UploadId;
    try {
        ({ UploadId } = await client.send(new CreateMultipartUploadCommand({ Bucket, Key, ContentType })));
        const Parts = [];
        for (let position = 0; position < file.size; position += partSize) {
            const Body = Buffer.alloc(Math.min(partSize, file.size - position));
            let offset = 0;
            while (offset < Body.length) {
                const { bytesRead } = await handle.read(Body, offset, Body.length - offset, position + offset);
                if (!bytesRead) throw new Error('Archivo temporal incompleto');
                offset += bytesRead;
            }
            const PartNumber = Parts.length + 1;
            const { ETag } = await client.send(new UploadPartCommand({ Bucket, Key, UploadId, PartNumber, Body }));
            Parts.push({ ETag, PartNumber });
        }
        return await client.send(
            new CompleteMultipartUploadCommand({ Bucket, Key, UploadId, MultipartUpload: { Parts } }),
        );
    } catch (error) {
        try {
            if (UploadId) await client.send(new AbortMultipartUploadCommand({ Bucket, Key, UploadId }));
        } catch {
            console.error('Multipart pendiente de limpieza:', Key, UploadId);
        }
        throw error;
    } finally {
        await handle.close();
    }
}
