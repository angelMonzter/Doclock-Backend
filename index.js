import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import db from './config/db.js';
import { jwtSecret } from './helpers/jwt.js';
import errores from './middleware/errores.js';
import authRoutes from './routes/authRoutes.js';
import usuariosRoutes from './routes/usuariosRoutes.js';
import rolesRoutes from './routes/rolesRoutes.js';
import categoriasRoutes from './routes/categoriasRoutes.js';
import carpetasRoutes from './routes/carpetasRoutes.js';
import archivosRoutes from './routes/archivosRoutes.js';
import historialRoutes from './routes/historialRoutes.js';
import configuracionRoutes from './routes/configuracionRoutes.js';
import tiposArchivoRoutes from './routes/tiposArchivoRoutes.js';
import mensajesRoutes from './routes/mensajesRoutes.js';
import cargasRoutes from './routes/cargasRoutes.js';
import papeleraOperacionesRoutes from './routes/papeleraOperacionesRoutes.js';

export const app = express();
const origins = (process.env.CORS_ORIGIN || 'http://localhost:5173').split(',').map((value) => value.trim());

app.disable('x-powered-by');
app.use(helmet());
app.use(cors({ origin: origins }));
app.use(express.json({ limit: '256kb' }));

// Liveness: no abre conexiones ni verifica servicios externos.
app.get('/api/health', (req, res) => res.json({ status: 'ok', servicio: 'sistema-documentos' }));
app.use('/api/auth', authRoutes);
app.use('/api/usuarios', usuariosRoutes);
app.use('/api/roles', rolesRoutes);
app.use('/api/categorias', categoriasRoutes);
app.use('/api/carpetas', carpetasRoutes);
app.use('/api/archivos', archivosRoutes);
app.use('/api/cargas', cargasRoutes);
app.use('/api/papelera', papeleraOperacionesRoutes);
app.use('/api/historial', historialRoutes);
app.use('/api/configuracion', configuracionRoutes);
app.use('/api/tipos-archivo', tiposArchivoRoutes);
app.use('/api/mensajes', mensajesRoutes);
app.use((req, res) => res.status(404).json({ msg: 'Ruta no encontrada' }));
app.use(errores);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    jwtSecret();
    const port = Number(process.env.PORT || 4000);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT no válido');
    const uploadTimeout = Number(process.env.UPLOAD_REQUEST_TIMEOUT_MS || 900000);
    if (!Number.isSafeInteger(uploadTimeout) || uploadTimeout < 60000 || uploadTimeout > 86400000)
        throw new Error('UPLOAD_REQUEST_TIMEOUT_MS debe estar entre 60000 y 86400000');
    const server = app.listen(port, () => console.log('API de documentos en puerto', port));
    server.requestTimeout = uploadTimeout;
    server.on('error', (error) => {
        console.error('No se pudo iniciar la API:', error.code);
        process.exitCode = 1;
    });
    const shutdown = () => {
        server.close(() => db.end());
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
}

export default app;
