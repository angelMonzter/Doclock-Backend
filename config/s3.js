import { S3Client } from '@aws-sdk/client-s3';
import './db.js';
import { errorHttp } from '../helpers/validaciones.js';

let client;

//code mode S3: perfiles locales y roles EC2 usan la cadena de credenciales del SDK.

export const storage = () => {
    if (!process.env.S3_BUCKET) throw errorHttp(503, 'Configura S3_BUCKET y el acceso al almacenamiento');
    if (!client) {
        client = new S3Client({
            region: process.env.AWS_REGION || 'us-east-1',
            ...(process.env.S3_ENDPOINT ? { endpoint: process.env.S3_ENDPOINT } : {}),
            forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
            ...(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY ? {
                credentials: {
                    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
                    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
                    ...(process.env.AWS_SESSION_TOKEN ? { sessionToken: process.env.AWS_SESSION_TOKEN } : {}),
                },
            } : {}),
        });
    }
    return { client, bucket: process.env.S3_BUCKET };
};
