import { limiteArchivo } from '../helpers/politicaCarga.js';
import multer from 'multer';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configuracionArchivos } from '../helpers/documentos.js';
import { errorHttp } from '../helpers/validaciones.js';

const recibir = (multiple) => async (req, res, next) => {
    const config = await configuracionArchivos();
    const serverLimit = Number(process.env.UPLOAD_MAX_BYTES || 52428800);
    if (!Number.isSafeInteger(serverLimit) || serverLimit < 1) throw new Error('UPLOAD_MAX_BYTES no válido');
    const count = multiple ? Math.min(Number(config.archivos_maximos_por_carga), 20) : 1;
    const directory = await mkdtemp(join(tmpdir(), 'documentos-api-'));
    let cleaned = false;
    const cleanup = async () => {
        if (cleaned) return;
        cleaned = true;
        try {
            await rm(directory, { recursive: true, force: true });
        } catch {
            console.error('No se pudo limpiar temporal de carga:', directory);
        }
    };

    const parser = multer({
        dest: directory,
        limits: {
            fileSize: limiteArchivo(config, req.user),
            files: count,
            fields: 6,
            fieldSize: 2000,
            parts: count + 6,
        },
    });
    const handler = multiple ? parser.array('archivos', count) : parser.single('archivo');
    handler(req, res, async (error) => {
        if (error) {
            await cleanup();
            return next(error);
        }
        res.once('finish', cleanup);
        res.once('close', cleanup);
        if (req.aborted || res.destroyed) {
            await cleanup();
            return;
        }
        if (multiple ? !req.files?.length : !req.file) {
            return next(errorHttp(400, 'Envía archivos en el campo ' + (multiple ? 'archivos' : 'archivo')));
        }
        next();
    });
};

export const uploadLote = recibir(true);
export default recibir(false);
