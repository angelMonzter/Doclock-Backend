import { randomInt } from 'node:crypto';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export default function generarId() {
    return Array.from({ length: 10 }, () => alphabet[randomInt(alphabet.length)]).join('');
}
