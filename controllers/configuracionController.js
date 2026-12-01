import {
    bytesReservados,
    estadoCrecimiento,
    nivelesConfigurados,
} from '../helpers/crecimientoAlmacenamiento.js';
import {
    tiposAdicionales,
    extensionesBloqueadas,
} from '../helpers/tiposCarga.js';
import {
    findOne,
    insert,
    query,
    transaction,
    update,
} from '../helpers/dbHelpers.js';
import { limiteArchivo } from '../helpers/politicaCarga.js';
import generarId from '../helpers/generarId.js';
import registrarHistorial from '../helpers/historial.js';
import {
    color,
    entero,
    errorHttp,
    opcion,
    opcional,
    texto,
    validarActivo,
    validarCampos,
} from '../helpers/validaciones.js';

const schemas = {
    apariencia: {
        table: 'configuracion_apariencia',
        defaults: {
            nombre_empresa: 'Sistema documental',
            tema: 'claro',
            imagen_empresa_s3: null,
            color_menu: '#194e3e',
            color_menu_texto: '#FFFFFF',
            color_menu_activo: '#347c60',
        },
        fields: {
            nombre_empresa: (v) => texto(v, 'nombre_empresa', 150),
            tema: (v) => opcion(v, ['claro', 'oscuro', 'sistema']),
            imagen_empresa_s3: (v) => opcional(v, 'imagen_empresa_s3', 1024),
            color_menu: color,
            color_menu_texto: color,
            color_menu_activo: color,
        },
    },
    archivos: {
        table: 'configuracion_archivos',
        defaults: {
            tamano_maximo_bytes: 10485760,
            archivos_maximos_por_carga: 10,
            almacenamiento_maximo_bytes: null,
            dias_papelera: 30,
            permitir_descargas: 1,
            permitir_reemplazar_archivos: 0,
        },
        fields: {
            tamano_maximo_bytes: (v) => entero(v, 1),
            archivos_maximos_por_carga: (v) => entero(v, 1, 65535),
            almacenamiento_maximo_bytes: (v) =>
                v === null ? null : entero(v, 1),
            dias_papelera: (v) => entero(v, 0, 65535),
            permitir_descargas: validarActivo,
            permitir_reemplazar_archivos: validarActivo,
        },
    },
};

export const obtener = async (req, res) => {
    const schema = schemas[req.params.tipo];
    if (!schema) throw errorHttp(404, 'Configuración no encontrada');
    const row = await findOne(schema.table, 'ambito', 'global');
    if (!row) throw errorHttp(404, 'La configuración global aún no existe');
    res.json(row);
};

export const usoArchivos = async (req, res) => {
    const config = await findOne('configuracion_archivos', 'ambito', 'global');
    if (!config) throw errorHttp(404, 'La configuración global aún no existe');
    const serverLimit = Number(process.env.UPLOAD_MAX_BYTES || 52428800);
    if (!Number.isSafeInteger(serverLimit) || serverLimit < 1)
        throw new Error('UPLOAD_MAX_BYTES no válido');
    const [uso] = await query(
        'SELECT COALESCE(SUM(tamano_bytes), 0) AS bytes FROM archivos_versiones',
    );
    res.json({
        bytes_utilizados: uso.bytes,
        crecimiento: estadoCrecimiento(
            config,
            nivelesConfigurados(config).length ? await bytesReservados() : 0n,
        ),
        extensiones_adicionales: Object.keys(tiposAdicionales),
        politica_formatos: {
            modo: 'exclusiones',
            excluidas: extensionesBloqueadas,
        },
        almacenamiento_maximo_bytes: config.almacenamiento_maximo_bytes,
        tamano_maximo_efectivo_bytes: limiteArchivo(config, req.user),
        archivos_maximos_efectivos: Math.min(
            Number(config.archivos_maximos_por_carga),
            20,
        ),
        permitir_descargas: config.permitir_descargas,
        permitir_reemplazar_archivos: config.permitir_reemplazar_archivos,
    });
};

export const actualizar = async (req, res) => {
    const schema = schemas[req.params.tipo];
    if (!schema) throw errorHttp(404, 'Configuración no encontrada');
    validarCampos(req.body, Object.keys(schema.fields));
    if (!Object.keys(req.body).length)
        throw errorHttp(400, 'No hay datos para actualizar');
    const cambios = Object.fromEntries(
        Object.entries(req.body).map(([key, value]) => [
            key,
            schema.fields[key](value),
        ]),
    );
    await transaction(async (connection) => {
        const [antes] = await query(
            'SELECT * FROM ' + schema.table + ' WHERE ambito = ? FOR UPDATE',
            ['global'],
            connection,
        );
        const data = {
            ...schema.defaults,
            ...antes,
            ...cambios,
            sid_usuario_actualizacion: req.user.id_usuario,
        };
        if (
            req.params.tipo === 'archivos' &&
            nivelesConfigurados(antes ?? {}).length &&
            cambios.almacenamiento_maximo_bytes !== undefined &&
            String(cambios.almacenamiento_maximo_bytes) !==
                String(antes.almacenamiento_maximo_bytes)
        ) {
            throw errorHttp(
                400,
                'La capacidad sigue los niveles automáticos; modifica los niveles en código y base de datos.',
            );
        }
        if (
            req.params.tipo === 'archivos' &&
            data.almacenamiento_maximo_bytes !== null
        ) {
            if (data.almacenamiento_maximo_bytes < data.tamano_maximo_bytes)
                throw errorHttp(
                    400,
                    'La capacidad total no puede ser menor al tamaño máximo por archivo',
                );
            const [uso] = await query(
                'SELECT COALESCE(SUM(tamano_bytes), 0) AS bytes FROM archivos_versiones',
                [],
                connection,
            );
            if (BigInt(uso.bytes) > BigInt(data.almacenamiento_maximo_bytes))
                throw errorHttp(
                    409,
                    'La capacidad no puede ser menor al almacenamiento utilizado',
                );
        }
        const id = antes?.id_configuracion || generarId();
        if (antes) {
            await update(
                schema.table,
                { ...cambios, sid_usuario_actualizacion: req.user.id_usuario },
                'id_configuracion',
                id,
                connection,
            );
        } else {
            await insert(
                schema.table,
                { ...data, id_configuracion: id, ambito: 'global' },
                connection,
            );
        }
        await registrarHistorial(
            req,
            {
                accion: antes ? 'actualizar' : 'crear',
                entidad: schema.table,
                id,
                descripcion: 'Configuración global actualizada',
                antes,
                despues: cambios,
            },
            connection,
        );
    });
    res.json({ msg: 'Configuración guardada' });
};
