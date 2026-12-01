import { extensionCarga } from '../helpers/tiposCarga.js';
import { asegurarCapacidad } from '../helpers/crecimientoAlmacenamiento.js';
import { randomUUID, createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { insert, query, transaction } from '../helpers/dbHelpers.js';
import { configuracionArchivos } from '../helpers/documentos.js';
import { limiteArchivo, PART_BYTES } from '../helpers/politicaCarga.js';
import {
    cargaDirectory,
    idCarga,
    obtenerCarga,
    partesRecibidas,
} from '../helpers/cargasReanudables.js';
import {
    errorHttp,
    texto,
    validarId,
    opcional,
    validarCampos,
} from '../helpers/validaciones.js';
import { crearLote, reemplazar } from './archivosController.js';

function autorizar(req, metadata) {
    const permission = metadata.target
        ? 'puede_editar_archivos'
        : 'puede_subir_archivos';
    if (Number(req.user[permission]) !== 1)
        throw errorHttp(403, 'Tu rol no permite esta carga');
}

async function politica(req, metadata) {
    autorizar(req, metadata);
    for (const file of metadata.files) {
        try {
            extensionCarga(file.name);
        } catch (error) {
            throw errorHttp(400, error.message);
        }
    }
    const config = await configuracionArchivos();
    if (metadata.target && !config.permitir_reemplazar_archivos)
        throw errorHttp(403, 'El reemplazo de archivos está deshabilitado');
    if (
        metadata.files.length >
        Math.min(Number(config.archivos_maximos_por_carga), 20)
    )
        throw errorHttp(400, 'Demasiados archivos');
    if (
        metadata.files.some(
            (file) => file.size > limiteArchivo(config, req.user),
        )
    )
        throw errorHttp(
            413,
            'El archivo supera el límite actual de tu rol o del servidor',
        );
    return config;
}

export async function iniciar(req, res) {
    validarCampos(req.body, [
        'id',
        'files',
        'categoryId',
        'folderId',
        'description',
        'target',
        'comment',
    ]);
    const id = idCarga(req.body.id);
    if (
        !Array.isArray(req.body.files) ||
        !req.body.files.length ||
        req.body.files.length > 20
    )
        throw errorHttp(400, 'Selecciona de 1 a 20 archivos');
    const target = req.body.target ? validarId(req.body.target) : null;
    if (target && req.body.files.length !== 1)
        throw errorHttp(400, 'Selecciona una sola versión');
    const metadata = {
        target,
        comment: opcional(req.body.comment, 'comentario', 500),
        categoryId: target ? null : validarId(req.body.categoryId),
        folderId: req.body.folderId ? validarId(req.body.folderId) : null,
        description: opcional(req.body.description, 'descripcion', 500),
        files: req.body.files.map((file) => {
            validarCampos(file, ['name', 'title', 'size', 'hashes']);
            if (
                !Number.isSafeInteger(file.size) ||
                file.size < 1 ||
                file.size > 3_000_000_000
            )
                throw errorHttp(400, 'Tamaño de archivo inválido');
            if (
                !Array.isArray(file.hashes) ||
                file.hashes.length !== Math.ceil(file.size / PART_BYTES) ||
                file.hashes.some(
                    (hash) =>
                        typeof hash !== 'string' ||
                        !/^[a-f0-9]{64}$/.test(hash),
                )
            )
                throw errorHttp(400, 'Integridad de partes inválida');
            return {
                name: texto(file.name, 'nombre', 255),
                title: texto(file.title, 'titulo', 150),
                size: file.size,
                hashes: file.hashes,
            };
        }),
    };
    await politica(req, metadata);
    await transaction(async (connection) => {
        const config = await configuracionArchivos(connection, true);
        // Serializa altas del mismo usuario para acotar temporales incluso con varias pestañas.
        await query(
            'SELECT id_usuario FROM usuarios WHERE id_usuario = ? FOR UPDATE',
            [req.user.id_usuario],
            connection,
        );
        const existing = await query(
            'SELECT id_carga FROM cargas_reanudables WHERE id_carga = ?',
            [id],
            connection,
        );
        if (existing.length) {
            const row = await obtenerCarga(
                id,
                req.user.id_usuario,
                connection,
                true,
            );
            if (!isDeepStrictEqual(row.metadata, metadata))
                throw errorHttp(409, 'Esta carga corresponde a otros archivos');
            return;
        }
        const [count] = await query(
            'SELECT COUNT(*) AS total FROM cargas_reanudables WHERE sid_usuario = ? AND resultado IS NULL AND expira > UTC_TIMESTAMP()',
            [req.user.id_usuario],
            connection,
        );
        if (Number(count.total) >= 3)
            throw errorHttp(
                409,
                'Ya tienes tres cargas pendientes; reanúdalas o cancélalas',
            );
        const requested = metadata.files.reduce(
            (total, file) => total + BigInt(file.size),
            0n,
        );
        await asegurarCapacidad(req, config, requested, connection);
        await insert(
            'cargas_reanudables',
            {
                id_carga: id,
                sid_usuario: req.user.id_usuario,
                metadata: JSON.stringify(metadata),
                expira: new Date(Date.now() + 7 * 86400000),
            },
            connection,
        );
    });
    return estado(req, res);
}

export async function pendientes(req, res) {
    const rows = await query(
        'SELECT id_carga FROM cargas_reanudables WHERE sid_usuario = ? AND resultado IS NULL AND expira > UTC_TIMESTAMP() ORDER BY fecha_creacion DESC LIMIT 3',
        [req.user.id_usuario],
    );
    const items = [];
    for (const row of rows) {
        const carga = await obtenerCarga(row.id_carga, req.user.id_usuario);
        const permission = carga.metadata.target
            ? 'puede_editar_archivos'
            : 'puede_subir_archivos';
        if (!req.user[permission]) continue;
        const { target, comment, categoryId, folderId, description, files } =
            carga.metadata;
        items.push({
            id: carga.id_carga,
            names: files.map((file) => file.name),
            expires: carga.expira,
            target,
            comment,
            categoryId,
            folderId,
            description,
            files: files.map(({ name, title, size }) => ({
                name,
                title,
                size,
            })),
        });
    }
    res.json(items);
}

export async function estado(req, res) {
    const row = await obtenerCarga(
        req.params.id || req.body.id,
        req.user.id_usuario,
    );
    autorizar(req, row.metadata);
    res.json({
        id: row.id_carga,
        partBytes: PART_BYTES,
        received: row.resultado ? [] : await partesRecibidas(row),
        ids: row.resultado,
        expires: row.expira,
    });
}

export async function recibirParte(req, res) {
    const row = await obtenerCarga(req.params.id, req.user.id_usuario);
    await politica(req, row.metadata);
    if (row.resultado) throw errorHttp(409, 'La carga ya está completa');
    const index = Number(req.params.file),
        part = Number(req.params.part);
    const file = row.metadata.files[index];
    if (
        !Number.isInteger(index) ||
        !Number.isInteger(part) ||
        part < 0 ||
        !file?.hashes[part]
    )
        throw errorHttp(400, 'Parte inválida');
    const expected = Math.min(PART_BYTES, file.size - part * PART_BYTES);
    const directory = cargaDirectory(row.id_carga);
    await mkdir(directory, { recursive: true });
    const temporary = join(directory, randomUUID() + '.tmp');
    let size = 0;
    const hash = createHash('sha256');
    try {
        await pipeline(
            req,
            new Transform({
                transform(chunk, _encoding, callback) {
                    size += chunk.length;
                    if (size > expected)
                        return callback(
                            errorHttp(413, 'Parte demasiado grande'),
                        );
                    hash.update(chunk);
                    callback(null, chunk);
                },
            }),
            createWriteStream(temporary, { flags: 'wx' }),
        );
        if (size !== expected || hash.digest('hex') !== file.hashes[part])
            throw errorHttp(400, 'Parte incompleta o checksum incorrecto');
        await transaction(async (connection) => {
            const current = await obtenerCarga(
                row.id_carga,
                req.user.id_usuario,
                connection,
                true,
            );
            if (current.resultado) throw errorHttp(409, 'Carga finalizada');
            const destination = join(
                directory,
                `${index}-${part}-${file.hashes[part]}.part`,
            );
            await rename(temporary, destination);
        });
        res.json({ received: true });
    } finally {
        await rm(temporary, { force: true });
    }
}

export async function finalizar(req, res) {
    const row = await obtenerCarga(req.params.id, req.user.id_usuario);
    autorizar(req, row.metadata);
    if (row.resultado) return res.json({ ids: row.resultado });
    await politica(req, row.metadata);
    const received = await partesRecibidas(row);
    if (received.some((parts) => parts.some((part) => !part)))
        throw errorHttp(409, 'Faltan partes por subir');
    const directory = cargaDirectory(row.id_carga);
    const assembled = [];
    try {
        for (const [index, file] of row.metadata.files.entries()) {
            const path = join(directory, randomUUID() + '.assembled');
            assembled.push({ path, size: file.size, originalname: file.name });
            async function* chunks() {
                for (const [part, hash] of file.hashes.entries()) {
                    yield* createReadStream(
                        join(directory, `${index}-${part}-${hash}.part`),
                    );
                }
            }
            await pipeline(chunks(), createWriteStream(path, { flags: 'wx' }));
        }
        req.uploadSessionId = row.id_carga;
        if (row.metadata.target) {
            req.params.id = row.metadata.target;
            req.file = assembled[0];
            req.body = { comentario: row.metadata.comment };
            return await reemplazar(req, res);
        }
        req.files = assembled;
        req.body = {
            sid_categoria: row.metadata.categoryId,
            sid_carpeta: row.metadata.folderId,
            descripcion: row.metadata.description,
            titulos: JSON.stringify(
                row.metadata.files.map((file) => file.title),
            ),
        };
        await crearLote(req, res);
    } finally {
        await Promise.all(
            assembled.map((file) => rm(file.path, { force: true })),
        );
    }
}

export async function cancelar(req, res) {
    await transaction(async (connection) => {
        const row = await obtenerCarga(
            req.params.id,
            req.user.id_usuario,
            connection,
            true,
        );
        if (row.resultado)
            throw errorHttp(
                409,
                'La carga ya fue guardada; consulta Documentos',
            );
        await query(
            'UPDATE cargas_reanudables SET expira = UTC_TIMESTAMP() WHERE id_carga = ?',
            [row.id_carga],
            connection,
        );
    });
    res.json({
        msg: 'Carga cancelada; los temporales se retirarán en la limpieza programada',
    });
}
