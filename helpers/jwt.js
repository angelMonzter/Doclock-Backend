import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });

export const jwtSecret = () => {
    const secret = process.env.JWT_SECRET;
    if (!secret || secret.length < 32 || secret.startsWith('replace-with-')) {
        throw new Error('Configura JWT_SECRET con al menos 32 caracteres aleatorios');
    }
    return secret;
};

export default function generarJWT(id) {
    return jwt.sign({ id }, jwtSecret(), {
        algorithm: 'HS256',
        expiresIn: process.env.JWT_EXPIRES_IN || '7d',
        issuer: 'sistema-documentos',
        audience: 'sistema-documentos-api',
    });
}
