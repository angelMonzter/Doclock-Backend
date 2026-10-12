import mysql from 'mysql2';
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });

// Las conexiones se abren únicamente al ejecutar consultas.
const db = mysql.createPool({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'sistema_documentos',
    charset: 'UTF8_BIN',
    timezone: 'Z',
    dateStrings: true,
    waitForConnections: true,
    connectionLimit: Number(process.env.DB_CONNECTION_LIMIT || 10),
    multipleStatements: false,
});

db.on('connection', (connection) => {
    connection.query("SET time_zone = '+00:00'");
});

export default db;
