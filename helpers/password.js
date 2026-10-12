import bcrypt from 'bcryptjs';
import { scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

export const hashPassword = (password) => bcrypt.hash(password, 12);

export const verificarPassword = async (password, hash) => {
    if (typeof hash !== 'string') return false;
    if (/^\$2[aby]\$/.test(hash)) return bcrypt.compare(password, hash);
    const parts = hash.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const [, n, r, p, salt, hex] = parts;
    if (n !== '16384' || r !== '8' || p !== '1' || !/^[a-f0-9]{128}$/i.test(hex)) return false;
    const expected = Buffer.from(hex, 'hex');
    const actual = await scryptAsync(password, salt, expected.length, { N: 16384, r: 8, p: 1 });
    return timingSafeEqual(expected, actual);
};
