import { verificarOrigen } from '../helpers/proteccionCarpetas.js';
import { asegurarCapacidad } from '../helpers/crecimientoAlmacenamiento.js';
import { pendientesPapelera } from './papeleraController.js';
import { registrarEstadisticaCarga } from '../helpers/estadisticasCarga.js';
import {
    resultadoAnterior,
    completarRegistro,
} from '../helpers/cargasReanudables.js';
import {
    detectarTipoCarga,
    extensionBloqueada,
    tiposAdicionales,
} from '../helpers/tiposCarga.js';
import { limiteArchivo } from '../helpers/politicaCarga.js';
import {
    find,
    findOne,
    insert,
    query,
    transaction,
    update,
} from '../helpers/dbHelpers.js';
import generarId from '../helpers/generarId.js';
import registrarHistorial from '../helpers/historial.js';
import { urlDescarga } from '../helpers/almacenamiento.js';
import { conS3 } from '../helpers/s3Transaction.js';
import { prefijoCarpeta, moverVersiones } from '../helpers/carpetasS3.js';
import { paginaSQL } from '../helpers/listadoPaginado.js';
//code mode S3
import {
    archivoPorId,
    carpetaActiva,
    categoriaActiva,
    configuracionArchivos,
} from '../helpers/documentos.js';
import {
    errorHttp,
    opcional,
    paginacion,
    texto,
    validarCampos,
    validarId,
} from '../helpers/validaciones.js';

const metadata = (body, parcial = false) => {
    validarCampos(body, [
        'titulo',
        'descripcion',
        'sid_categoria',
        'sid_carpeta',
    ]);
    const data = {};
    if (!parcial || body.titulo !== undefined)
        data.titulo = texto(body.titulo, 'titulo', 150);
    if (!parcial || body.descripcion !== undefined)
        data.descripcion = opcional(body.descripcion, 'descripcion', 500);
    if (!parcial || body.sid_categoria !== undefined)
        data.sid_categoria = validarId(body.sid_categoria);
    if (!parcial || body.sid_carpeta !== undefined)
        data.sid_carpeta =
            body.sid_carpeta == null || body.sid_carpeta === ''
                ? null
                : validarId(body.sid_carpeta);
    if (!Object.keys(data).length)
        throw errorHttp(400, 'No hay datos para actualizar');
    return data;
};

const validarArchivo = async (file, config, connection, req) => {
    if (!file.size || file.size > Number(config.tamano_maximo_bytes))
        throw errorHttp(
            400,
            'El archivo excede el tamaño permitido o está vacío',
        );
    const nombre = texto(file.originalname, 'nombre_original', 255);
    const extension = nombre.split('.').pop().toLowerCase();
    if (extensionBloqueada(extension))
        throw errorHttp(400, 'Tipo de archivo no permitido');
    const detected = await detectarTipoCarga(file.path, extension);
    if (!detected)
        throw errorHttp(400, 'No se pudo reconocer el tipo real del archivo');
    const [tipo] = await query(
        'SELECT * FROM tipos_archivo_permitidos WHERE tipo_mime = ? AND activo = 1 FOR UPDATE',
        [detected.mime],
        connection,
    );
    const extensiones =
        tipo &&
        (typeof tipo.extensiones === 'string'
            ? JSON.parse(tipo.extensiones)
            : tipo.extensiones);
    if (
        !tiposAdicionales[extension]?.includes(detected.mime) &&
        (!tipo ||
            !Array.isArray(extensiones) ||
            !extensiones.includes(extension))
    ) {
        throw errorHttp(
            400,
            'El tipo real o la extensión del archivo no están permitidos',
        );
    }
    await asegurarCapacidad(req, config, file.size, connection);
    return {
        nombre_original: nombre,
        extension,
        tipo_mime: detected.mime,
        tamano_bytes: file.size,
    };
};

const guardarVersion = async (
    req,
    archivoId,
    numero,
    config,
    connection,
    s3,
) => {
    const file = req.file;
    const datos = await validarArchivo(
        file,
        { ...config, tamano_maximo_bytes: limiteArchivo(config, req.user) },
        connection,
        req,
    );
    const id = generarId();
    const nombre_s3 = id + '.' + datos.extension;
    const prefix = await prefijoCarpeta(
        req.destinationFolder ?? null,
        connection,
    );
    const ruta_s3 = prefix + archivoId + '/' + nombre_s3;
    const s3_version_id = await s3.upload(
        ruta_s3,
        { path: file.path, size: file.size },
        datos.tipo_mime,
    );
    await insert(
        'archivos_versiones',
        {
            id_version: id,
            sid_archivo: archivoId,
            numero_version: numero,
            ...datos,
            nombre_s3,
            ruta_s3,
            s3_version_id,
            sid_usuario_subida: req.user.id_usuario,
            comentario: opcional(req.body.comentario, 'comentario', 500),
        },
        connection,
    );
    await registrarEstadisticaCarga(
        {
            id_version: id,
            sid_categoria: req.destinationCategory ?? req.body.sid_categoria,
            tamano_bytes: datos.tamano_bytes,
            es_version: numero > 1 ? 1 : 0,
        },
        connection,
    );
    return id;
};

const conAlmacenamiento = conS3;

export const listar = async (req, res) => {
    if (req.query.paginated === '1') {
        const conditions = [];
        const values = [];
        for (const field of ['sid_categoria', 'sid_carpeta']) {
            if (req.query[field]) {
                conditions.push(field + ' = ?');
                values.push(validarId(req.query[field]));
            }
        }
        if (req.query.search) {
            const search = texto(req.query.search, 'search', 200);
            conditions.push(
                '(LOCATE(LOWER(?), LOWER(titulo)) > 0 OR LOCATE(LOWER(?), LOWER(nombre_original)) > 0)',
            );
            values.push(search, search);
        }
        if (req.query.extension) {
            conditions.push('extension = ?');
            values.push(texto(req.query.extension, 'extension', 20));
        }
        const where = conditions.length
            ? ' WHERE ' + conditions.join(' AND ')
            : '';
        return res.json(
            await paginaSQL(
                req,
                'vista_archivos',
                where,
                values,
                req.query.sort === 'name'
                    ? 'titulo ASC, id_archivo ASC'
                    : 'fecha_subida DESC, id_archivo DESC',
            ),
        );
    }
    const where = {};
    if (req.query.sid_categoria !== undefined)
        where.sid_categoria = validarId(req.query.sid_categoria);
    if (req.query.sid_carpeta !== undefined)
        where.sid_carpeta =
            req.query.sid_carpeta === 'raiz'
                ? null
                : validarId(req.query.sid_carpeta);
    if (req.query.papelera === '1') {
        res.json(
            await find('archivos', {
                ...paginacion(req),
                where: { ...where, activo: 0, en_purga: 0 },
                orderBy: 'fecha_eliminacion DESC',
            }),
        );
    } else {
        res.json(
            await find('vista_archivos', {
                ...paginacion(req),
                where,
                orderBy: 'fecha_subida DESC, id_archivo DESC',
            }),
        );
    }
};

export const obtener = async (req, res) => {
    const row = await findOne(
        'vista_archivos',
        'id_archivo',
        validarId(req.params.id),
    );
    if (!row) throw errorHttp(404, 'Archivo no encontrado');
    res.json(row);
};

export const crear = async (req, res) => {
    const data = metadata(req.body);
    const id = generarId();
    await conAlmacenamiento(async (connection, keys) => {
        const config = await configuracionArchivos(connection, true);
        await categoriaActiva(data.sid_categoria, connection);
        await carpetaActiva(data.sid_carpeta, connection);
        const version = await guardarVersion(
            { ...req, destinationFolder: data.sid_carpeta },
            id,
            1,
            config,
            connection,
            keys,
        );
        await insert(
            'archivos',
            {
                id_archivo: id,
                ...data,
                sid_usuario_subida: req.user.id_usuario,
                sid_version_actual: version,
            },
            connection,
        );
        await registrarHistorial(
            req,
            {
                accion: 'subir',
                entidad: 'archivos',
                id,
                descripcion: 'Documento cargado',
                despues: { ...data, sid_version_actual: version },
            },
            connection,
        );
    });
    res.status(201).json({ msg: 'Documento cargado', id_archivo: id });
};

export const crearLote = async (req, res) => {
    const { titulos, ...shared } = req.body;
    let titles;
    if (titulos !== undefined) {
        try {
            titles = JSON.parse(titulos);
        } catch {
            throw errorHttp(400, 'titulos debe ser un arreglo JSON');
        }
        if (!Array.isArray(titles) || titles.length !== req.files.length)
            throw errorHttp(400, 'Envía un título por archivo');
        titles = titles.map((title) => texto(title, 'titulo', 150));
    }
    const data = metadata({
        ...shared,
        ...(titles ? { titulo: titles[0] } : {}),
    });
    const ids = [];
    await conAlmacenamiento(async (connection, keys) => {
        const config = await configuracionArchivos(connection, true);
        const previous = await resultadoAnterior(req, connection);
        if (previous) {
            ids.push(...previous);
            return;
        }
        if (req.files.length > config.archivos_maximos_por_carga)
            throw errorHttp(400, 'La carga supera la cantidad configurada');
        await categoriaActiva(data.sid_categoria, connection);
        await carpetaActiva(data.sid_carpeta, connection);
        for (const [index, file] of req.files.entries()) {
            const id = generarId();
            const version = await guardarVersion(
                { ...req, file, destinationFolder: data.sid_carpeta },
                id,
                1,
                config,
                connection,
                keys,
            );
            await insert(
                'archivos',
                {
                    id_archivo: id,
                    ...data,
                    titulo: titles?.[index] ?? data.titulo,
                    sid_usuario_subida: req.user.id_usuario,
                    sid_version_actual: version,
                },
                connection,
            );
            await registrarHistorial(
                req,
                {
                    accion: 'subir',
                    entidad: 'archivos',
                    id,
                    descripcion: 'Documento cargado en lote',
                    despues: {
                        ...data,
                        titulo: titles?.[index] ?? data.titulo,
                        sid_version_actual: version,
                    },
                },
                connection,
            );
            ids.push(id);
        }
        await completarRegistro(req, ids, connection);
    });
    res.status(201).json({ msg: 'Documentos cargados', ids });
};

export const actualizar = async (req, res) => {
    const id = validarId(req.params.id);
    const data = metadata(req.body, true);
    await conS3(async (connection, s3) => {
        await configuracionArchivos(connection, true);
        const antes = await archivoPorId(id, connection);
        if (data.sid_categoria)
            await categoriaActiva(data.sid_categoria, connection);
        if (data.sid_carpeta !== undefined)
            await carpetaActiva(data.sid_carpeta, connection);
        if (
            data.sid_carpeta !== undefined &&
            data.sid_carpeta !== antes.sid_carpeta
        ) {
            await verificarOrigen(antes.sid_carpeta, connection);
            await moverVersiones(
                id,
                await prefijoCarpeta(data.sid_carpeta, connection),
                connection,
                s3,
            );
        }
        await update('archivos', data, 'id_archivo', id, connection);
        await registrarHistorial(
            req,
            {
                accion: 'actualizar',
                entidad: 'archivos',
                id,
                descripcion: 'Metadatos actualizados',
                antes,
                despues: data,
            },
            connection,
        );
    });
    res.json({ msg: 'Documento actualizado' });
};

export const versiones = async (req, res) => {
    const id = validarId(req.params.id);
    const archivo = await findOne('archivos', 'id_archivo', id);
    if (!archivo || archivo.en_purga)
        throw errorHttp(404, 'Archivo no encontrado');
    if (req.query.paginated === '1')
        return res.json(
            await paginaSQL(
                req,
                'vista_archivos_versiones',
                ' WHERE sid_archivo = ?',
                [id],
                'numero_version DESC, id_version ASC',
            ),
        );
    res.json(
        await find('vista_archivos_versiones', {
            ...paginacion(req),
            where: { sid_archivo: id },
            orderBy: 'numero_version DESC',
        }),
    );
};

export const papelera = async (req, res) => {
    const source =
        "(SELECT id_archivo AS id, titulo AS name, 'archivos' AS kind, fecha_eliminacion FROM archivos WHERE activo = 0 AND en_purga = 0 UNION ALL SELECT id_carpeta AS id, nombre AS name, 'carpetas' AS kind, fecha_eliminacion FROM carpetas WHERE activo = 0 AND en_purga = 0) AS papelera";
    const page = await paginaSQL(
        req,
        source,
        '',
        [],
        'fecha_eliminacion DESC, kind ASC, id ASC',
    );
    res.json({
        ...page,
        pendientes: req.user.puede_vaciar_papelera
            ? await pendientesPapelera()
            : 0,
    });
};

export const resumen = async (req, res) => {
    const bounds = ['from', 'to'].map((key) => {
        const value = req.query[key];
        if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)))
            throw errorHttp(400, 'Fecha inválida');
        return new Date(value).toISOString().replace('T', ' ').replace('Z', '');
    });
    const [summary] = await query(
        'SELECT COUNT(*) AS total, COUNT(DISTINCT sid_categoria) AS categories, COALESCE(SUM(fecha_subida >= ? AND fecha_subida < ?), 0) AS today FROM vista_archivos',
        bounds,
    );
    const folders = await query(
        'SELECT sid_carpeta AS id, COUNT(*) AS total FROM vista_archivos GROUP BY sid_carpeta',
    );
    const extensions = await query(
        'SELECT DISTINCT extension FROM vista_archivos ORDER BY extension',
    );
    res.json({
        total: Number(summary.total),
        categories: Number(summary.categories),
        today: Number(summary.today),
        folders,
        extensions: extensions.map((row) => row.extension),
    });
};

export const reemplazar = async (req, res) => {
    const id = validarId(req.params.id);
    validarCampos(req.body, ['comentario']);
    await conAlmacenamiento(async (connection, keys) => {
        const config = await configuracionArchivos(connection, true);
        if (await resultadoAnterior(req, connection)) return;
        if (!config.permitir_reemplazar_archivos)
            throw errorHttp(403, 'El reemplazo de archivos está deshabilitado');
        const antes = await archivoPorId(id, connection);
        const [row] = await query(
            'SELECT COALESCE(MAX(numero_version), 0) + 1 AS siguiente FROM archivos_versiones WHERE sid_archivo = ?',
            [id],
            connection,
        );
        const version = await guardarVersion(
            {
                ...req,
                destinationFolder: antes.sid_carpeta,
                destinationCategory: antes.sid_categoria,
            },
            id,
            Number(row.siguiente),
            config,
            connection,
            keys,
        );
        await update(
            'archivos',
            { sid_version_actual: version },
            'id_archivo',
            id,
            connection,
        );
        await registrarHistorial(
            req,
            {
                accion: 'reemplazar',
                entidad: 'archivos',
                id,
                descripcion: 'Nueva versión cargada',
                nombre: antes.titulo,
                antes: { sid_version_actual: antes.sid_version_actual },
                despues: { sid_version_actual: version },
            },
            connection,
        );
        await completarRegistro(req, [id], connection);
    });
    res.status(201).json({
        msg: 'Nueva versión creada',
        ...(req.uploadSessionId ? { ids: [id] } : {}),
    });
};

export const restaurarVersion = async (req, res) => {
    const id = validarId(req.params.id);
    const version = validarId(req.params.versionId);
    await transaction(async (connection) => {
        const config = await configuracionArchivos(connection, true);
        if (!config.permitir_reemplazar_archivos)
            throw errorHttp(
                403,
                'La restauración de versiones está deshabilitada',
            );
        const antes = await archivoPorId(id, connection);
        const [row] = await query(
            'SELECT id_version FROM archivos_versiones WHERE id_version = ? AND sid_archivo = ?',
            [version, id],
            connection,
        );
        if (!row) throw errorHttp(404, 'La versión no pertenece al archivo');
        await update(
            'archivos',
            { sid_version_actual: version },
            'id_archivo',
            id,
            connection,
        );
        await registrarHistorial(
            req,
            {
                accion: 'restaurar_version',
                entidad: 'archivos',
                id,
                descripcion: 'Versión anterior restaurada',
                nombre: antes.titulo,
                antes: { sid_version_actual: antes.sid_version_actual },
                despues: { sid_version_actual: version },
            },
            connection,
        );
    });
    res.json({ msg: 'Versión restaurada' });
};

const cambiarPapelera = async (req, res, restaurar) => {
    const id = validarId(req.params.id);
    await transaction(async (connection) => {
        await configuracionArchivos(connection, true);
        const antes = await archivoPorId(id, connection, restaurar ? 0 : 1);
        if (!restaurar) await verificarOrigen(antes.sid_carpeta, connection);
        if (restaurar) {
            await carpetaActiva(antes.sid_carpeta, connection);
            await categoriaActiva(antes.sid_categoria, connection);
        }
        const data = {
            activo: restaurar ? 1 : 0,
            ...('lote_eliminacion' in antes ? { lote_eliminacion: null } : {}),
            ...('raiz_eliminacion' in antes ? { raiz_eliminacion: null } : {}),
            fecha_eliminacion: restaurar ? null : new Date(),
            sid_usuario_eliminacion: restaurar ? null : req.user.id_usuario,
        };
        await update('archivos', data, 'id_archivo', id, connection);
        await registrarHistorial(
            req,
            {
                accion: restaurar ? 'restaurar' : 'eliminar',
                entidad: 'archivos',
                id,
                descripcion: restaurar
                    ? 'Documento restaurado'
                    : 'Documento enviado a papelera',
                antes,
                despues: data,
            },
            connection,
        );
    });
    res.json({
        msg: restaurar
            ? 'Documento restaurado'
            : 'Documento enviado a papelera',
    });
};

export const eliminar = (req, res) => cambiarPapelera(req, res, false);
export const restaurar = (req, res) => cambiarPapelera(req, res, true);

export const descargar = async (req, res) => {
    const config = await configuracionArchivos();
    if (!config.permitir_descargas)
        throw errorHttp(403, 'Las descargas están deshabilitadas');
    const archivo = await findOne(
        'archivos',
        'id_archivo',
        validarId(req.params.id),
    );
    if (!archivo || !archivo.activo)
        throw errorHttp(404, 'Archivo no encontrado');
    const id = req.params.versionId
        ? validarId(req.params.versionId)
        : archivo.sid_version_actual;
    const [version] = await query(
        'SELECT * FROM archivos_versiones WHERE id_version = ? AND sid_archivo = ?',
        [id, archivo.id_archivo],
    );
    if (!version) throw errorHttp(404, 'Versión no encontrada');
    const base = archivo.titulo.replace(/[\\/\u0000-\u001f]/g, '_');
    const nombre = base.toLowerCase().endsWith('.' + version.extension)
        ? base
        : base + '.' + version.extension;
    const url = await urlDescarga(
        version.ruta_s3,
        nombre,
        version.s3_version_id,
    );
    await registrarHistorial(req, {
        accion: 'solicitar_descarga',
        entidad: 'archivos',
        id: archivo.id_archivo,
        descripcion: 'Enlace de descarga generado',
        nombre: archivo.titulo,
        despues: { id_version: id },
    });
    res.json({ url, expires_in: 300 });
};
