import test, { before, after, beforeEach, mock } from 'node:test';

import assert from 'node:assert/strict';

import { once } from 'node:events';

import { scryptSync, randomUUID, createHash } from 'node:crypto';

import { limpiarCarga } from '../helpers/cargasReanudables.js';

import { S3Client, PutObjectCommand, DeleteObjectCommand, CopyObjectCommand } from '@aws-sdk/client-s3';

import app from '../index.js';

import db from '../config/db.js';

import generarId from '../helpers/generarId.js';

import generarJWT from '../helpers/jwt.js';

import { hashPassword, verificarPassword } from '../helpers/password.js';

import { find, insert, transaction } from '../helpers/dbHelpers.js';



const admin = {

    id_usuario: 'USUARIO001',

    nombre: 'Mariana',

    correo: 'mariana@example.com',

    sid_rol: 'ROLADMIN01',

    puede_gestionar_usuarios: 1,

    puede_gestionar_categorias: 1,

    puede_gestionar_carpetas: 1,

    puede_gestionar_configuracion: 1,

    puede_ver_archivos: 1,

    puede_subir_archivos: 1,

    puede_editar_archivos: 1,

    puede_eliminar_archivos: 1,

    puede_ver_historial: 1,

};

const config = {

    id_configuracion: 'CFGARCH001',

    ambito: 'global',

    tamano_maximo_bytes: 10485760,

    archivos_maximos_por_carga: 10,

    almacenamiento_maximo_bytes: 1073741824,

    permitir_descargas: 1,

    permitir_reemplazar_archivos: 1,

};

let server;

let base;

let actor;

let responder;

let calls;

let events;

let objects;

let commitError;

let sdkError;

let s3Responder;

const dispatch = (sql, values, callback) => {

    calls.push({ sql, values });

    try {

        let result;

        if (sql.includes('r.puede_ver_archivos')) result = actor ? [actor] : [];

        else if (responder) result = responder(sql, values);

        if (result === undefined) {

            if (/^(INSERT|UPDATE|DELETE) /.test(sql)) result = { affectedRows: 1 };

            else throw new Error('Consulta no simulada: ' + sql);

        }

        callback(null, result);

    } catch (error) {

        callback(error);

    }

};



before(async () => {

    process.env.S3_BUCKET = 'test-bucket';

    process.env.AWS_ACCESS_KEY_ID = 'test-key';

    process.env.AWS_SECRET_ACCESS_KEY = 'test-secret';

    mock.method(db, 'query', dispatch);

    mock.method(db, 'getConnection', (callback) =>

        callback(null, {

            query: dispatch,

            promise: () => ({

                beginTransaction: async () => events.push('begin'),

                commit: async () => {

                    events.push('commit');

                    if (commitError) throw commitError;

                },

                rollback: async () => events.push('rollback'),

            }),

            release: () => events.push('release'),

            destroy: () => events.push('destroy'),

        }),

    );

    mock.method(S3Client.prototype, 'send', async (command) => {

        objects.push(command);

        if (s3Responder) return s3Responder(command);

        if (sdkError && command instanceof PutObjectCommand) throw sdkError;

        return { VersionId: 'aws-version-' + objects.length };

    });

    server = app.listen(0, '127.0.0.1');

    await once(server, 'listening');

    base = 'http://127.0.0.1:' + server.address().port;

});



after(async () => {

    await new Promise((resolve) => server.close(resolve));

    mock.restoreAll();

    await db.promise().end();

});



beforeEach(() => {

    actor = { ...admin };

    responder = undefined;

    calls = [];

    events = [];

    objects = [];

    commitError = undefined;

    sdkError = undefined;

    s3Responder = undefined;

});



const request = async (path, { method = 'GET', body, auth = true, headers = {} } = {}) => {

    const response = await fetch(base + path, {

        method,

        headers: {

            ...(auth ? { Authorization: 'Bearer ' + generarJWT(admin.id_usuario) } : {}),

            ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),

            ...headers,

        },

        body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),

    });

    return { status: response.status, data: await response.json() };

};



test('La API arranca y health no consulta la BD', async () => {

    const result = await request('/api/health', { auth: false });

    assert.equal(result.status, 200);

    assert.equal(calls.length, 0);

});



test('Historial pagina y aplica todos los filtros antes del límite, sin interpolar texto', async () => {

    responder = (sql) => {

        if (sql.startsWith('SELECT COUNT(*)')) return [{ total: 41 }];

        if (sql.startsWith('SELECT DISTINCT')) return [{ entidad: 'archivos', accion: 'subir' }];

        if (sql.startsWith('SELECT * FROM vista_historial'))

            return [{ id_historial: 'HISTORY001', usuario: 'Admin', fecha_evento: '2026-10-11 12:00:00' }];

    };

    const params = new URLSearchParams({

        paginated: '1',

        limit: '10',

        offset: '20',

        search: "O'Hara_%",

        entidad: 'archivos',

        accion: 'subir',

        from: '2026-10-10T06:00:00.000Z',

        to: '2026-10-12T06:00:00.000Z',

    });

    const result = await request('/api/historial?' + params);

    assert.equal(result.status, 200);

    assert.equal(result.data.total, 41);

    assert.equal(result.data.offset, 20);

    assert.deepEqual(result.data.actions, ['subir']);

    const count = calls.find((call) => call.sql.startsWith('SELECT COUNT(*)'));

    const page = calls.find((call) => call.sql.startsWith('SELECT * FROM vista_historial'));

    assert.deepEqual(page.values.slice(0, -2), count.values);

    assert.deepEqual(page.values.slice(-2), [10, 20]);

    assert.ok(page.sql.includes('fecha_evento >= ? AND fecha_evento < ?'));

    assert.ok(!page.sql.includes("O'Hara"));

});



test('Paginación valida límites y fechas y conserva permisos', async () => {

    for (const suffix of [

        'limit=101',

        'offset=-1',

        'from=incorrecta',

        'from=2026-10-12T00:00:00.000Z&to=2026-10-11T00:00:00.000Z',

    ]) {

        assert.equal((await request('/api/historial?paginated=1&' + suffix)).status, 400);

    }

    actor.puede_ver_historial = 0;

    assert.equal((await request('/api/historial?paginated=1')).status, 403);

});



test('Tablas administrativas corrigen una página vacía tras eliminar y mantienen listas legacy', async () => {

    responder = (sql) => {

        if (sql.startsWith('SELECT COUNT(*)')) return [{ total: 21 }];

        if (sql.startsWith('SELECT *')) return [{ id_categoria: 'CATEGORIA1' }];

    };

    for (const path of ['/api/categorias', '/api/roles', '/api/usuarios']) {

        const result = await request(path + '?paginated=1&limit=10&offset=90&status=active&search=Prueba');

        assert.equal(result.status, 200);

        assert.equal(result.data.offset, 20);

        assert.equal(result.data.total, 21);

        assert.equal(Array.isArray((await request(path)).data), true);

    }

});



test('Documentos, versiones y papelera tienen límites y orden estable', async () => {

    responder = (sql) => {

        if (sql.startsWith('SELECT COUNT(*)')) return [{ total: 27 }];

        if (sql.startsWith('SELECT *')) return [{ id_archivo: 'ARCHIVO001' }];

    };

    for (const path of ['/api/archivos', '/api/archivos/ARCHIVO001/versiones', '/api/archivos/papelera']) {

        const result = await request(path + '?paginated=1&limit=25&offset=25');

        assert.equal(result.status, 200);

        assert.equal(result.data.total, 27);

        assert.equal(result.data.offset, 25);

    }

    assert.ok(calls.some((call) => call.sql.includes('UNION ALL')));

});



test('El resumen de almacenamiento cuenta todas las versiones y publica los límites efectivos', async () => {

    responder = (sql) => {

        if (sql.includes('configuracion_archivos'))

            return [{ ...config, archivos_maximos_por_carga: 30, tamano_maximo_bytes: 999999999 }];

        if (sql.includes('SUM(tamano_bytes)')) return [{ bytes: '987654' }];

    };

    const result = await request('/api/configuracion/archivos/uso');

    assert.equal(result.status, 200);

    assert.equal(result.data.bytes_utilizados, '987654');

    assert.equal(result.data.archivos_maximos_efectivos, 20);

    assert.equal(

        result.data.tamano_maximo_efectivo_bytes,

        Math.min(999999999, Number(process.env.UPLOAD_MAX_BYTES || 52428800)),

    );

    assert.equal(result.data.almacenamiento_maximo_bytes, config.almacenamiento_maximo_bytes);

    assert.ok(

        calls.some(({ sql }) => sql === 'SELECT COALESCE(SUM(tamano_bytes), 0) AS bytes FROM archivos_versiones'),

    );

});



test('El resumen exige sesión y no inventa configuración si no existe', async () => {

    assert.equal((await request('/api/configuracion/archivos/uso', { auth: false })).status, 401);

    responder = () => [];

    assert.equal((await request('/api/configuracion/archivos/uso')).status, 404);

});



test('Todos los módulos requieren autenticación', async () => {

    for (const route of [

        'usuarios',

        'roles',

        'categorias',

        'carpetas',

        'archivos',

        'historial',

        'configuracion/archivos',

        'tipos-archivo',

        'mensajes',

    ]) {

        assert.equal((await request('/api/' + route, { auth: false })).status, 401);

    }

    assert.equal(calls.length, 0);

});



test('No se conservan rutas del sistema anterior ni registro público', async () => {

    assert.equal((await request('/api/mascotas')).status, 404);

    assert.equal((await request('/api/auth/register', { method: 'POST', body: {}, auth: false })).status, 404);

});



test('Rechaza JWT inválido antes de consultar', async () => {

    const result = await request('/api/auth/me', { headers: { Authorization: 'Bearer inventado' } });

    assert.equal(result.status, 401);

    assert.equal(calls.length, 0);

});



test('Un usuario inactivo no puede reutilizar su token', async () => {

    actor = null;

    assert.equal((await request('/api/auth/me')).status, 401);

});



test('Permisos se revisan en cada petición', async () => {

    actor.puede_gestionar_usuarios = 0;

    assert.equal((await request('/api/usuarios')).status, 403);

});



test('Genera IDs de 10 caracteres con variación', () => {

    const ids = Array.from({ length: 2000 }, generarId);

    assert.ok(ids.every((id) => /^[A-Za-z0-9]{10}$/.test(id)));

    assert.equal(new Set(ids).size, ids.length);

});



test('Contraseñas bcrypt y scrypt son verificables; incorrectas se rechazan', async () => {

    const password = 'MiClave-1234';

    const hash = await hashPassword(password);

    assert.equal(await verificarPassword(password, hash), true);

    assert.equal(await verificarPassword('Otra', hash), false);

    const salt = 'salt-de-prueba';

    const key = scryptSync(password, salt, 64).toString('hex');

    const oldHash = 'scrypt$16384$8$1$' + salt + '$' + key;

    assert.equal(await verificarPassword(password, oldHash), true);

    assert.equal(await verificarPassword('Otra', oldHash), false);

    assert.equal(await verificarPassword(password, 'texto-plano'), false);

});



test('Login admite el hash exacto del SQL y no devuelve contraseña', async () => {

    const hash =

        'scrypt$16384$8$1$9728a73380334cab1920814b1c7bd2ac$72bbd7dce20262997550af20c676a24874476afae940383b8a5cb2b664c5ad9501ab9ccda9081889cda9d56f354ee3d16242081a5c263dac0750717073824fd2';

    responder = (sql) => {

        if (sql.includes('FROM ' + String.fromCharCode(96) + 'usuarios'))

            return [{ ...admin, activo: 1, password: hash }];

        if (sql.includes('FROM ' + String.fromCharCode(96) + 'roles'))

            return [{ id_rol: admin.sid_rol, activo: 1, nombre: 'Admin', puede_ver_archivos: 1 }];

        if (sql.includes('SELECT u.id_usuario FROM usuarios')) return [{ id_usuario: admin.id_usuario }];

    };

    const result = await request('/api/auth/login', {

        method: 'POST',

        auth: false,

        body: { correo: admin.correo, password: 'SoloDemo-2026!' },

    });

    assert.equal(result.status, 200);

    assert.ok(result.data.token);

    assert.equal(result.data.perfil.password, undefined);

    assert.deepEqual(events, ['begin', 'commit', 'release']);

    assert.ok(!JSON.stringify(calls.filter((call) => call.sql.startsWith('INSERT'))).includes(hash));

});



test('Login rechaza roles inactivos', async () => {

    const password = await hashPassword('Clave-1234');

    responder = (sql) => (sql.includes('usuarios') ? [{ ...admin, activo: 1, password }] : [{ activo: 0 }]);

    assert.equal(

        (

            await request('/api/auth/login', {

                method: 'POST',

                auth: false,

                body: { correo: admin.correo, password: 'Clave-1234' },

            })

        ).status,

        403,

    );

});



test('Helpers parametrizan valores y bloquean identificadores manipulados', async () => {

    responder = () => [];

    const value = "' OR 1=1 --";

    await find('usuarios', { where: { correo: value }, limit: 5 });

    assert.ok(!calls[0].sql.includes(value));

    assert.equal(calls[0].values[0], value);

    assert.throws(() => insert('usuarios; DROP TABLE roles', { nombre: 'X' }));

    assert.throws(() => find('usuarios', { limit: '1;DELETE' }));

});



test('Una transacción fallida ejecuta rollback y libera la conexión', async () => {

    await assert.rejects(

        transaction(async () => {

            throw new Error('falla');

        }),

        /falla/,

    );

    assert.deepEqual(events, ['begin', 'rollback', 'release']);

});



test('La API convierte errores de trigger sin filtrar detalles SQL', async () => {

    responder = () => {

        throw Object.assign(new Error('SQL privado'), { code: 'ER_SIGNAL_EXCEPTION' });

    };

    const result = await request('/api/categorias', { method: 'POST', body: { nombre: 'Nueva' } });

    assert.equal(result.status, 400);

    assert.ok(!JSON.stringify(result.data).includes('SQL privado'));

    assert.deepEqual(events, ['begin', 'rollback', 'release']);

});



test('Los catálogos validan campos y registran historial', async () => {

    const result = await request('/api/categorias', { method: 'POST', body: { nombre: 'Informe', color: '#123456' } });

    assert.equal(result.status, 201);

    assert.match(result.data.id_categoria, /^[A-Za-z0-9]{10}$/);

    assert.equal(calls.filter((call) => call.sql.startsWith('INSERT')).length, 2);

    assert.deepEqual(events, ['begin', 'commit', 'release']);

    assert.equal(

        (await request('/api/categorias', { method: 'POST', body: { nombre: 'Informe', id_categoria: 'FORZADO001' } }))

            .status,

        400,

    );

});



test('Rechaza edición del propio rol y desactivación propia', async () => {

    responder = () => [{ id_rol: admin.sid_rol, activo: 1 }];

    assert.equal((await request('/api/roles/' + admin.sid_rol, { method: 'PATCH', body: { activo: 0 } })).status, 409);

    assert.equal((await request('/api/usuarios/' + admin.id_usuario, { method: 'DELETE' })).status, 409);

});



test('Crear usuario valida su FK lógica antes de insertar', async () => {

    responder = () => [];

    const result = await request('/api/usuarios', {

        method: 'POST',

        body: { nombre: 'Luis', correo: 'luis@example.com', password: 'Clave-1234', sid_rol: 'NOEXISTE01' },

    });

    assert.equal(result.status, 400);

    assert.equal(calls.filter((call) => call.sql.startsWith('INSERT')).length, 0);

});



test('No admite extensiones mal formadas ni colores incorrectos', async () => {

    assert.equal(

        (

            await request('/api/tipos-archivo', {

                method: 'POST',

                body: { tipo_mime: 'application/pdf', extensiones: ['.PDF'] },

            })

        ).status,

        400,

    );

    assert.equal(

        (await request('/api/categorias', { method: 'POST', body: { nombre: 'Informe', color: 'rojo' } })).status,

        400,

    );

});



test('No permite ciclos entre carpetas', async () => {

    responder = (sql, values) => {

        if (sql.includes('configuracion_archivos')) return [config];

        if (sql.includes('FROM carpetas'))

            return [

                {

                    id_carpeta: values[0],

                    activo: 1,

                    sid_carpeta_padre: values[0] === 'CARPETA001' ? null : 'CARPETA001',

                },

            ];

    };

    const result = await request('/api/carpetas/CARPETA001', {

        method: 'PATCH',

        body: { sid_carpeta_padre: 'CARPETA002' },

    });

    assert.equal(result.status, 409);

    assert.deepEqual(events, ['begin', 'rollback', 'release']);

});



test('Eliminar una carpeta requiere permiso específico y confirmación del contenido', async () => {

    assert.equal((await request('/api/carpetas/CARPETA001', { method: 'DELETE' })).status, 403);

    actor.puede_eliminar_carpetas = 1;

    responder = (sql) => {

        if (sql.includes('configuracion_archivos')) return [config];

        if (sql.includes('SELECT * FROM carpetas')) return [{ id_carpeta: 'CARPETA001', nombre: 'Proyectos', sid_carpeta_padre: null, activo: 1 }];

        if (sql.includes('FROM archivos WHERE sid_carpeta IN')) return [{ id_archivo: 'ARCHIVO001', sid_carpeta: 'CARPETA001', activo: 1 }];

        if (sql.includes('COUNT(*)')) return [{ total: 1 }];

    };

    assert.equal((await request('/api/carpetas/CARPETA001', { method: 'DELETE' })).status, 409);

});



test('Rechaza restaurar una versión de otro archivo', async () => {

    responder = (sql) => {

        if (sql.includes('configuracion_archivos')) return [config];

        if (sql.includes('FROM archivos WHERE'))

            return [{ id_archivo: 'ARCHIVO001', activo: 1, sid_version_actual: 'VERSION001' }];

        if (sql.includes('FROM archivos_versiones')) return [];

    };

    assert.equal(

        (await request('/api/archivos/ARCHIVO001/versiones/VERSION002/restaurar', { method: 'POST' })).status,

        404,

    );

    assert.equal(calls.filter((call) => call.sql.startsWith('UPDATE')).length, 0);

});



test('Restaurar una versión conserva las versiones existentes', async () => {

    responder = (sql) => {

        if (sql.includes('configuracion_archivos')) return [config];

        if (sql.includes('FROM archivos WHERE'))

            return [{ id_archivo: 'ARCHIVO001', activo: 1, sid_version_actual: 'VERSION002' }];

        if (sql.includes('FROM archivos_versiones')) return [{ id_version: 'VERSION001' }];

    };

    assert.equal(

        (await request('/api/archivos/ARCHIVO001/versiones/VERSION001/restaurar', { method: 'POST' })).status,

        200,

    );

    assert.ok(!calls.some((call) => call.sql.startsWith('DELETE')));

    assert.deepEqual(events, ['begin', 'commit', 'release']);

});



test('Configuración impide una cuota menor al espacio utilizado', async () => {

    responder = (sql) => (sql.includes('SUM(') ? [{ bytes: 3000 }] : [{ ...config, tamano_maximo_bytes: 100 }]);

    assert.equal(

        (await request('/api/configuracion/archivos', { method: 'PATCH', body: { almacenamiento_maximo_bytes: 1000 } }))

            .status,

        409,

    );

});



const uploadResponder = (sql) => {

    if (sql.includes('configuracion_archivos')) return [config];

    if (sql.includes('FROM categorias')) return [{ id_categoria: 'CATINFO001' }];

    if (sql.includes('FROM tipos_archivo_permitidos'))

        return [{ extensiones: ['pdf'], tipo_mime: 'application/pdf', activo: 1 }];

    if (sql.includes('SUM(tamano_bytes)')) return [{ bytes: 0 }];

};

const form = (mime = 'application/pdf', content = '%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n') => {

    const body = new FormData();

    body.append('titulo', 'Informe');

    body.append('sid_categoria', 'CATINFO001');

    body.append('archivo', new Blob([content], { type: mime }), 'informe.pdf');

    return body;

};



test('Eliminar requiere permiso separado incluso por PATCH; un rol ocupado no puede desactivarse', async () => {

    actor.puede_eliminar_archivos = 0;

    responder = () => [{ id_usuario: 'USUARIO002', activo: 1 }];

    assert.equal((await request('/api/usuarios/USUARIO002', { method: 'DELETE' })).status, 403);

    assert.equal((await request('/api/usuarios/USUARIO002', { method: 'PATCH', body: { activo: 0 } })).status, 403);

    assert.equal(calls.filter((call) => call.sql.startsWith('UPDATE')).length, 0);

    actor.puede_eliminar_archivos = 1;

    responder = (sql) =>

        sql.includes('FROM usuarios') ? [{ id_usuario: 'USUARIO002' }] : [{ id_rol: 'ROLEOTHER1', activo: 1 }];

    assert.equal((await request('/api/roles/ROLEOTHER1', { method: 'DELETE' })).status, 409);

});



test('Un solo permiso controla DELETE en todas las tablas administrativas', async () => {

    const paths = [

        '/api/usuarios/USUARIO002',

        '/api/roles/ROLEOTHER1',

        '/api/categorias/CATINFO001',

        '/api/tipos-archivo/TIPOARCH01',

        '/api/mensajes/MENSAJE001',

    ];

    actor.puede_eliminar_archivos = 0;

    for (const path of [...paths, '/api/carpetas/CARPETA001']) {

        assert.equal((await request(path, { method: 'DELETE' })).status, 403, path);

    }

    actor.puede_eliminar_archivos = 1;

    responder = (sql) => {

        if (sql.includes('WHERE sid_rol = ?')) return [];

        if (sql.startsWith('SELECT')) return [{ id_rol: 'ROLEOTHER1', id_usuario: 'USUARIO002', activo: 1 }];

    };

    for (const path of paths) assert.equal((await request(path, { method: 'DELETE' })).status, 200, path);

    for (const table of ['usuarios', 'roles', 'categorias', 'tipos_archivo_permitidos', 'mensajes_sistema']) {

        assert.ok(calls.some((call) => call.sql.startsWith('DELETE FROM `' + table + '`')), table);

    }

    assert.ok(!calls.some((call) => call.sql.startsWith('UPDATE')));

    actor.puede_gestionar_usuarios = 0;

    assert.equal((await request('/api/usuarios/USUARIO002', { method: 'DELETE' })).status, 403);

});



test('Estadísticas exigen lectura, completan días sin actividad y validan el rango', async () => {

    actor.puede_ver_archivos = 0;

    assert.equal((await request('/api/archivos/estadisticas?from=2026-11-24&to=2026-11-25')).status, 403);

    actor.puede_ver_archivos = 1;

    responder = (sql) =>

        sql.includes('AS versions')

            ? [{ uploads: 2, bytes: 300, versions: 1 }]

            : sql.includes('AS day')

              ? [{ day: '2026-11-25', uploads: 2, bytes: 300 }]

              : [];

    const response = await request('/api/archivos/estadisticas?from=2026-11-24&to=2026-11-25');

    assert.equal(response.status, 200);

    assert.deepEqual(response.data.series, [

        { day: '2026-11-24', uploads: 0, bytes: 0 },

        { day: '2026-11-25', uploads: 2, bytes: 300 },

    ]);

    assert.equal((await request('/api/archivos/estadisticas?from=2026-02-30&to=2026-03-01')).status, 400);

});



test('Carga reanudable valida integridad, conserva partes, protege propietario y confirma una sola vez', async () => {

    const id = randomUUID();

    const content = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n');

    const hash = createHash('sha256').update(content).digest('hex');

    const body = {

        id,

        files: [{ name: 'informe.pdf', title: 'Informe', size: content.length, hashes: [hash] }],

        categoryId: 'CATINFO001',

        folderId: null,

        description: '',

    };

    let row;

    responder = (sql, values) => {

        if (sql.startsWith('SELECT id_usuario FROM usuarios')) return [{ id_usuario: actor.id_usuario }];

        if (sql.startsWith('SELECT id_carga FROM cargas_reanudables')) return row ? [{ id_carga: id }] : [];

        if (sql.startsWith('SELECT COUNT(*) AS total FROM cargas_reanudables')) return [{ total: 0 }];

        if (sql.startsWith('INSERT INTO `cargas_reanudables`')) {

            row = {

                id_carga: values[0],

                sid_usuario: values[1],

                metadata: values[2],

                expira: values[3],

                resultado: null,

            };

            return { affectedRows: 1 };

        }

        if (sql.startsWith('SELECT * FROM cargas_reanudables'))

            return row && values[1] === row.sid_usuario ? [row] : [];

        if (sql.startsWith('UPDATE `cargas_reanudables`')) {

            row.resultado = values[0];

            return { affectedRows: 1 };

        }

        return uploadResponder(sql);

    };

    const put = async (bytes) => {

        const response = await fetch(base + `/api/cargas/${id}/partes/0/0`, {

            method: 'PUT',

            headers: {

                Authorization: 'Bearer ' + generarJWT(admin.id_usuario),

                'Content-Type': 'application/octet-stream',

            },

            body: bytes,

        });

        return { status: response.status, data: await response.json() };

    };

    try {

        const first = await request('/api/cargas', { method: 'POST', body });

        assert.equal(first.status, 200, JSON.stringify(first.data));

        assert.deepEqual(first.data.received, [[false]]);

        assert.equal((await request(`/api/cargas/${id}/finalizar`, { method: 'POST' })).status, 409);

        assert.equal((await put(Buffer.alloc(content.length, 0))).status, 400);

        assert.equal((await put(content)).status, 200);

        assert.equal((await put(content)).status, 200);

        assert.deepEqual((await request('/api/cargas', { method: 'POST', body })).data.received, [[true]]);

        actor.id_usuario = 'USUARIO002';

        assert.equal((await request(`/api/cargas/${id}`)).status, 404);

        actor.id_usuario = admin.id_usuario;

        actor.puede_subir_archivos = 0;

        assert.equal((await put(content)).status, 403);

        actor.puede_subir_archivos = 1;

        const result = await request(`/api/cargas/${id}/finalizar`, { method: 'POST' });

        assert.equal(result.status, 201, JSON.stringify(result.data));

        const repeated = await request(`/api/cargas/${id}/finalizar`, { method: 'POST' });

        assert.deepEqual(repeated.data.ids, result.data.ids);

        assert.equal(objects.filter((command) => command instanceof PutObjectCommand).length, 1);

        assert.equal(calls.filter((call) => call.sql.startsWith('INSERT INTO `estadisticas_cargas`')).length, 1);

    } finally {

        await limpiarCarga(id);

    }

});



test('Carga crea archivo, versión e historial en una sola transacción', async () => {

    responder = uploadResponder;

    const result = await request('/api/archivos', { method: 'POST', body: form() });

    assert.equal(result.status, 201, JSON.stringify(result.data));

    assert.equal(calls.filter((call) => call.sql.startsWith('INSERT')).length, 4);

    assert.equal(objects.filter((command) => command instanceof PutObjectCommand).length, 1);

    assert.deepEqual(events, ['begin', 'commit', 'release']);

});



test('La sesión funciona con roles previos a la migración sin conceder permisos nuevos ni filtrar columnas', async () => {

    delete actor.puede_eliminar_archivos;

    actor.nombre = 'Nombre del rol';

    actor.nombre_usuario = 'Mariana';

    actor.descripcion = 'Campo interno del rol';

    const response = await request('/api/auth/me');

    assert.equal(response.status, 200);

    assert.equal(response.data.nombre, 'Mariana');

    assert.equal(response.data.puede_eliminar_archivos, 0);

    assert.equal(response.data.maximo_archivo_bytes, null);

    assert.equal(response.data.descripcion, undefined);

    assert.equal(response.data.nombre_usuario, undefined);

    const sql = calls.find((call) => call.sql.includes('FROM usuarios u')).sql;

    assert.ok(sql.includes('r.*'));

    assert.ok(!sql.includes('r.maximo_archivo_bytes'));

    assert.ok(!sql.includes('r.puede_eliminar_archivos'));

});



test('Sin tabla estadística la carga habitual conserva archivo, versión e historial', async () => {

    responder = (sql) => {

        if (sql.startsWith('INSERT INTO `estadisticas_cargas`'))

            throw Object.assign(new Error('Tabla no disponible'), { code: 'ER_NO_SUCH_TABLE' });

        return uploadResponder(sql);

    };

    const response = await request('/api/archivos', { method: 'POST', body: form() });

    assert.equal(response.status, 201);

    assert.ok(calls.some((call) => call.sql.startsWith('INSERT INTO `archivos`')));

    assert.ok(calls.some((call) => call.sql.startsWith('INSERT INTO `historial`')));

    assert.deepEqual(events, ['begin', 'commit', 'release']);

    assert.equal(objects.filter((command) => command instanceof DeleteObjectCommand).length, 0);

});



test('Los fallos reales de estadísticas revierten la carga; no se ocultan errores distintos de tabla inexistente', async () => {

    responder = (sql) => {

        if (sql.startsWith('INSERT INTO `estadisticas_cargas`'))

            throw Object.assign(new Error('Fallo de escritura'), { code: 'ER_LOCK_DEADLOCK' });

        return uploadResponder(sql);

    };

    assert.equal((await request('/api/archivos', { method: 'POST', body: form() })).status, 500);

    assert.ok(events.includes('rollback'));

});



test('Funciones pendientes de migración explican el problema sin exponer SQL ni credenciales', async () => {

    responder = () => {

        throw Object.assign(new Error('SQL privado'), { code: 'ER_BAD_FIELD_ERROR' });

    };

    const response = await request('/api/roles');

    assert.equal(response.status, 503);

    assert.match(response.data.msg, /estructura de la base de datos/);

    assert.ok(!response.data.msg.includes('SQL privado'));

});



test('Carga rechaza un MIME fingido antes de contactar S3', async () => {

    responder = uploadResponder;

    assert.equal(

        (await request('/api/archivos', { method: 'POST', body: form('application/pdf', 'Esto no es un PDF') })).status,

        400,

    );

    assert.equal(objects.length, 0);

});



test('Una falla de BD tras subir a S3 revierte y limpia el objeto', async () => {

    responder = (sql) => {

        if (sql.startsWith('INSERT INTO ' + String.fromCharCode(96) + 'archivos_versiones'))

            throw Object.assign(new Error('Duplicado'), { code: 'ER_DUP_ENTRY' });

        return uploadResponder(sql);

    };

    assert.equal((await request('/api/archivos', { method: 'POST', body: form() })).status, 409);

    assert.equal(objects.filter((command) => command instanceof DeleteObjectCommand).length, 1);

    assert.equal(objects.find((command) => command instanceof DeleteObjectCommand).input.VersionId, 'aws-version-1');

    assert.deepEqual(events, ['begin', 'rollback', 'release']);

});



test('Lote acepta títulos individuales y conserva el orden', async () => {

    responder = uploadResponder;

    const body = new FormData();

    body.append('titulos', JSON.stringify(['Proyección', 'Cotización']));

    body.append('sid_categoria', 'CATINFO001');

    for (const name of ['uno.pdf', 'dos.pdf']) body.append('archivos', new Blob(['%PDF-1.4\n%%EOF\n']), name);

    const result = await request('/api/archivos/lote', { method: 'POST', body });

    assert.equal(result.status, 201, JSON.stringify(result.data));

    const inserts = calls.filter(({ sql }) => sql.startsWith('INSERT INTO `archivos`'));

    assert.ok(inserts[0].values.includes('Proyección'));

    assert.ok(inserts[1].values.includes('Cotización'));

});



test('Carpeta nueva crea un marcador S3 visible y persiste su versión', async () => {

    let folder;

    responder = (sql, values) => {

        if (sql.includes('configuracion_archivos')) return [config];

        if (sql.startsWith('INSERT INTO `carpetas`')) {

            folder = { id_carpeta: values[0], nombre: values[1], sid_carpeta_padre: null, activo: 1 };

            return { affectedRows: 1 };

        }

        if (sql.includes('FROM carpetas WHERE id_carpeta')) return [folder];

        if (sql.startsWith('SELECT')) return [];

    };

    const result = await request('/api/carpetas', { method: 'POST', body: { nombre: 'Proyecciones' } });

    assert.equal(result.status, 201, JSON.stringify(result.data));

    assert.equal(objects[0].input.Key, 'Proyecciones/');

    assert.equal(objects[0].input.Body.length, 0);

    assert.ok(calls.some(({ sql, values }) => sql.startsWith('UPDATE `carpetas`') && values.includes('aws-version-1')));

});



test('Mover documento copia sus versiones antes de retirar las referencias físicas anteriores', async () => {

    responder = (sql) => {

        if (sql.includes('configuracion_archivos')) return [config];

        if (sql.includes('FROM archivos WHERE')) return [{ id_archivo: 'ARCHIVO001', sid_carpeta: null, activo: 1 }];

        if (sql.includes('FROM carpetas WHERE'))

            return [{ id_carpeta: 'CARPETA001', nombre: 'Cotizaciones', sid_carpeta_padre: null, activo: 1 }];

        if (sql.includes('FROM archivos_versiones WHERE'))

            return [

                {

                    id_version: 'VERSION001',

                    nombre_s3: 'VERSION001.pdf',

                    ruta_s3: 'documentos/ARCHIVO001/VERSION001.pdf',

                    s3_version_id: 'original-aws',

                },

            ];

    };

    const result = await request('/api/archivos/ARCHIVO001', { method: 'PATCH', body: { sid_carpeta: 'CARPETA001' } });

    assert.equal(result.status, 200, JSON.stringify(result.data));

    const copy = objects.find((command) => command instanceof CopyObjectCommand);

    assert.equal(copy.input.Key, 'Cotizaciones/ARCHIVO001/VERSION001.pdf');

    assert.ok(copy.input.CopySource.endsWith('?versionId=original-aws'));

    assert.equal(objects.find((command) => command instanceof DeleteObjectCommand).input.VersionId, 'original-aws');

    assert.ok(events.includes('commit'));

});



test('Un COMMIT incierto no elimina un objeto que podría estar confirmado', async () => {

    responder = uploadResponder;

    commitError = new Error('Respuesta de COMMIT perdida');

    assert.equal((await request('/api/archivos', { method: 'POST', body: form() })).status, 500);

    assert.equal(objects.filter((command) => command instanceof DeleteObjectCommand).length, 0);

});



test('Descargas respetan la configuración global', async () => {

    responder = () => [{ ...config, permitir_descargas: 0 }];

    assert.equal((await request('/api/archivos/ARCHIVO001/descarga')).status, 403);

});



test('Historial es de solo lectura por HTTP', async () => {

    assert.equal((await request('/api/historial', { method: 'POST', body: {} })).status, 404);

});



test('Carga múltiple guarda cada archivo y versión con IDs diferentes', async () => {

    responder = uploadResponder;

    const body = new FormData();

    body.append('titulo', 'Informes');

    body.append('sid_categoria', 'CATINFO001');

    for (const name of ['uno.pdf', 'dos.pdf']) {

        body.append('archivos', new Blob(['%PDF-1.4\n%%EOF\n'], { type: 'application/pdf' }), name);

    }

    const result = await request('/api/archivos/lote', { method: 'POST', body });

    assert.equal(result.status, 201, JSON.stringify(result.data));

    assert.equal(new Set(result.data.ids).size, 2);

    assert.equal(calls.filter((call) => call.sql.startsWith('INSERT')).length, 8);

    assert.deepEqual(events, ['begin', 'commit', 'release']);

});



test('Un lote que supera la cuota revierte también los archivos previos', async () => {

    let checks = 0;

    responder = (sql) => {

        if (sql.includes('SUM(tamano_bytes)'))

            return [{ bytes: ++checks > 1 ? config.almacenamiento_maximo_bytes : 0 }];

        return uploadResponder(sql);

    };

    const body = new FormData();

    body.append('titulo', 'Informes');

    body.append('sid_categoria', 'CATINFO001');

    for (const name of ['uno.pdf', 'dos.pdf']) {

        body.append('archivos', new Blob(['%PDF-1.4\n%%EOF\n'], { type: 'application/pdf' }), name);

    }

    assert.equal((await request('/api/archivos/lote', { method: 'POST', body })).status, 409);

    assert.equal(objects.filter((command) => command instanceof DeleteObjectCommand).length, 1);

    assert.deepEqual(events, ['begin', 'rollback', 'release']);

});



test('El reemplazo agrega versión sin sobrescribir la anterior', async () => {

    responder = (sql) => {

        if (sql.includes('FROM archivos WHERE'))

            return [{ id_archivo: 'ARCHIVO001', activo: 1, sid_version_actual: 'VERSION001' }];

        if (sql.includes('MAX(numero_version)')) return [{ siguiente: 2 }];

        return uploadResponder(sql);

    };

    const body = new FormData();

    body.append('comentario', 'Correcciones');

    body.append('archivo', new Blob(['%PDF-1.4\n%%EOF\n'], { type: 'application/pdf' }), 'revision.pdf');

    const result = await request('/api/archivos/ARCHIVO001/versiones', { method: 'POST', body });

    assert.equal(result.status, 201, JSON.stringify(result.data));

    const versionInsert = calls.find(

        (call) => call.sql.startsWith('INSERT') && call.sql.includes('archivos_versiones'),

    );

    assert.equal(versionInsert.values[2], 2);

    assert.ok(!calls.some((call) => /^(UPDATE|DELETE).*archivos_versiones/.test(call.sql)));

});



test('Crear mensajes, tipos y roles admite los campos de la BD', async () => {

    const requests = [

        ['mensajes', { codigo: 'CARGA_OK', contexto: 'archivos', titulo: 'Listo', contenido: 'Archivo cargado' }],

        ['tipos-archivo', { tipo_mime: 'application/pdf', extensiones: ['pdf'] }],

        ['roles', { nombre: 'Lector', puede_ver_archivos: 1 }],

    ];

    for (const [route, body] of requests) {

        const result = await request('/api/' + route, { method: 'POST', body });

        assert.equal(result.status, 201, JSON.stringify(result.data));

    }

});



test('Configuración de apariencia rechaza un tema desconocido', async () => {

    const result = await request('/api/configuracion/apariencia', { method: 'PATCH', body: { tema: 'otro' } });

    assert.equal(result.status, 400);

});



test('Usuarios se consultan mediante la vista sin contraseña', async () => {

    responder = (sql) => {

        assert.ok(sql.includes('vista_usuarios'));

        return [{ id_usuario: admin.id_usuario, nombre: admin.nombre }];

    };

    const result = await request('/api/usuarios');

    assert.equal(result.status, 200);

    assert.equal(result.data[0].password, undefined);

});



test('Vaciar papelera requiere permiso independiente y lectura', async () => {

    assert.equal((await request('/api/archivos/papelera/vaciar', { method: 'POST' })).status, 403);

    actor.puede_vaciar_papelera = 1;

    actor.puede_ver_archivos = 0;

    assert.equal((await request('/api/archivos/papelera/vaciar', { method: 'POST' })).status, 403);

    assert.equal(objects.length, 0);

});



function simularPurga() {

    actor.puede_vaciar_papelera = 1;

    const state = { pending: false, deleted: false };

    responder = (sql, values) => {

        if (sql === 'SELECT * FROM carpetas FOR UPDATE') return [];

        if (sql === 'SELECT * FROM archivos FOR UPDATE') return [{ id_archivo: 'ARCHIVO001', sid_carpeta: null, activo: 0 }];

        if (sql.includes("ambito = 'global'")) return [config];

        if (sql.includes('WHERE activo = 0 AND en_purga = 0'))

            return sql.includes('FROM archivos ') && !state.pending && !state.deleted

                ? [{ id_archivo: 'ARCHIVO001', titulo: 'Cotización', activo: 0 }]

                : [];

        if (sql.startsWith('UPDATE `archivos`') && sql.includes('en_purga')) state.pending = true;

        if (sql.startsWith("SELECT id_archivo AS id, 'archivos'"))

            return state.pending && !state.deleted ? [{ id: 'ARCHIVO001', kind: 'archivos' }] : [];

        if (sql.startsWith('SELECT * FROM archivos WHERE id_archivo = ? AND en_purga'))

            return state.deleted ? [] : [{ id_archivo: 'ARCHIVO001', titulo: 'Cotización', en_purga: 1 }];

        if (sql.startsWith('SELECT * FROM archivos_versiones'))

            return [{ ruta_s3: 'documentos/ARCHIVO001/version.pdf', s3_version_id: 'v1' }];

        if (sql.startsWith('DELETE FROM `archivos`')) state.deleted = true;

        if (sql.startsWith('SELECT (SELECT COUNT(*) FROM archivos WHERE en_purga'))

            return [{ total: state.pending && !state.deleted ? 1 : 0 }];

    };

    return state;

}



test('Vacía papelera y borra todas las versiones conocidas antes de liberar referencias y bytes', async () => {

    const state = simularPurga();

    s3Responder = (command) =>

        command instanceof DeleteObjectCommand

            ? {}

            : {

                  Versions: [

                      { Key: 'documentos/ARCHIVO001/version.pdf', VersionId: 'v1' },

                      { Key: 'documentos/ARCHIVO001/version.pdf', VersionId: 'v2' },

                  ],

                  DeleteMarkers: [{ Key: 'documentos/ARCHIVO001/version.pdf', VersionId: 'marker' }],

              };

    const result = await request('/api/archivos/papelera/vaciar', { method: 'POST' });

    assert.equal(result.status, 200);

    assert.equal(result.data.eliminados, 1);

    assert.equal(result.data.pendientes, 0);

    assert.equal(state.deleted, true);

    assert.deepEqual(

        objects.filter((command) => command instanceof DeleteObjectCommand).map((command) => command.input.VersionId),

        ['v1', 'v2', 'marker'],

    );

    assert.ok(

        calls.some(

            (call) =>

                call.sql.startsWith('INSERT INTO `historial`') &&

                call.values.some(

                    (value) => typeof value === 'string' && value.includes('Mariana eliminó el archivo «Cotización»'),

                ),

        ),

    );

});



test('Si S3 falla conserva versiones y estado pendiente; reintentar no elimina nuevos elementos', async () => {

    const state = simularPurga();

    s3Responder = () => {

        throw Object.assign(new Error('S3 no disponible'), { code: 'AccessDenied' });

    };

    const result = await request('/api/archivos/papelera/vaciar', { method: 'POST' });

    assert.equal(result.status, 200);

    assert.equal(result.data.pendientes, 1);

    assert.equal(state.pending, true);

    assert.equal(state.deleted, false);

    assert.equal(

        calls.some((call) => call.sql.startsWith('DELETE FROM archivos_versiones')),

        false,

    );

    calls = [];

    s3Responder = () => ({});

    const retry = await request('/api/archivos/papelera/vaciar', { method: 'POST', body: { solo_pendientes: true } });

    assert.equal(retry.data.pendientes, 0);

    assert.equal(

        calls.some((call) => call.sql.includes('WHERE activo = 0 AND en_purga = 0')),

        false,

    );

});



test('Un fallo al confirmar la solicitud no empieza a borrar objetos S3', async () => {

    simularPurga();

    commitError = new Error('Confirmación incierta');

    const result = await request('/api/archivos/papelera/vaciar', { method: 'POST' });

    assert.equal(result.status, 500);

    assert.equal(objects.length, 0);

});



test('Un archivo en limpieza no puede restaurarse ni mostrar sus versiones', async () => {

    responder = (sql) =>

        sql.includes("ambito = 'global'") ? [config] : [{ id_archivo: 'ARCHIVO001', activo: 0, en_purga: 1 }];

    assert.equal((await request('/api/archivos/ARCHIVO001/restaurar', { method: 'POST' })).status, 404);

    assert.equal((await request('/api/archivos/ARCHIVO001/versiones')).status, 404);

    assert.equal(objects.length, 0);

});



test('Vaciar conserva carpetas con contenido activo y explica por qué', async () => {

    actor.puede_vaciar_papelera = 1;

    responder = (sql) => {

        if (sql.includes("ambito = 'global'")) return [config];

        if (sql.includes('FROM carpetas WHERE activo = 0 AND en_purga = 0'))

            return [{ id_carpeta: 'CARPETA001', nombre: 'Proyectos', activo: 0, sid_carpeta_padre: null }];

        if (sql === 'SELECT * FROM carpetas FOR UPDATE') return [{ id_carpeta: 'CARPETA001', nombre: 'Proyectos', activo: 0, sid_carpeta_padre: null }];

        if (sql === 'SELECT * FROM archivos FOR UPDATE') return [{ id_archivo: 'ARCHIVO001', sid_carpeta: 'CARPETA001', activo: 1 }];

        if (sql.includes('FROM archivos WHERE activo = 0 AND en_purga = 0')) return [];

        if (sql.startsWith('SELECT (SELECT COUNT(*) FROM carpetas')) return [{ total: 1 }];

        if (sql.startsWith("SELECT id_archivo AS id, 'archivos'")) return [];

        if (sql.startsWith('SELECT (SELECT COUNT(*) FROM archivos WHERE en_purga')) return [{ total: 0 }];

    };

    const result = await request('/api/archivos/papelera/vaciar', { method: 'POST' });

    assert.equal(result.status, 200);

    assert.equal(result.data.eliminados, 0);

    assert.match(result.data.msg, /contenido activo/);

    assert.equal(

        calls.some((call) => call.sql.startsWith('UPDATE `carpetas`')),

        false,

    );

    assert.equal(objects.length, 0);

});





test('Acepta metadatos de 3 GB en 29 partes y rechaza exceso o rol de 100 MB', async () => {

    const original = process.env.UPLOAD_MAX_BYTES;

    process.env.UPLOAD_MAX_BYTES = '3000000000';

    const id = randomUUID();

    const body = { id, categoryId: 'CATINFO001', files: [{ name: 'grande.pdf', title: 'Prueba', size: 3e9, hashes: Array(29).fill('a'.repeat(64)) }] };

    let row;

    responder = (sql, values) => {

        if (sql.includes('FROM configuracion_archivos')) return [{ ...config, tamano_maximo_bytes: 3e9, almacenamiento_maximo_bytes: null }];

        if (sql.startsWith('SELECT id_usuario FROM usuarios')) return [{ id_usuario: actor.id_usuario }];

        if (sql.startsWith('SELECT id_carga FROM cargas_reanudables')) return [];

        if (sql.startsWith('SELECT COUNT(*)')) return [{ total: 0 }];

        if (sql.startsWith('INSERT INTO `cargas_reanudables`')) row = { id_carga: id, sid_usuario: actor.id_usuario, metadata: values[2], expira: values[3], resultado: null };

        if (sql.startsWith('SELECT * FROM cargas_reanudables')) return [row];

    };

    try {

        actor.maximo_archivo_bytes = 3e9;

        const response = await request('/api/cargas', { method: 'POST', body });

        assert.equal(response.status, 200, JSON.stringify(response.data));

        assert.equal(response.data.partBytes, 100 * 1024 * 1024);

        assert.equal(response.data.received[0].length, 29);

        body.files[0].size = 3e9 + 1;

        assert.equal((await request('/api/cargas', { method: 'POST', body })).status, 400);

        body.files[0].size = 3e9;

        actor.maximo_archivo_bytes = 100e6;

        assert.equal((await request('/api/cargas', { method: 'POST', body })).status, 413);

    } finally {

        if (original === undefined) delete process.env.UPLOAD_MAX_BYTES;

        else process.env.UPLOAD_MAX_BYTES = original;

        await limpiarCarga(id);

    }

});



test('La carga HTTP amplía al 90 %, registra historial y conserva el tope de 150 GB', async () => {

    const growthConfig = { ...config, almacenamiento_maximo_bytes: 50e9, crecimiento_niveles: [50e9, 100e9, 150e9] };

    let used = 45e9;

    responder = (sql) => {

        if (sql.includes('FROM configuracion_archivos')) return [growthConfig];

        if (sql.startsWith('SELECT metadata')) return [];

        if (sql.includes('SUM(tamano_bytes)')) return [{ bytes: used }];

        return uploadResponder(sql);

    };

    assert.equal((await request('/api/archivos', { method: 'POST', body: form() })).status, 201);

    const change = calls.find(call => call.sql.startsWith('UPDATE `configuracion_archivos`'));

    assert.equal(change.values[0], 100e9);

    assert.ok(calls.some(call => call.sql.startsWith('INSERT INTO `historial`') && call.values.some(value => typeof value === 'string' && value.includes('Ampliación automática'))));

    calls = [];

    growthConfig.almacenamiento_maximo_bytes = 150e9;

    used = 150e9;

    assert.equal((await request('/api/archivos', { method: 'POST', body: form() })).status, 409);

    assert.equal(calls.some(call => call.sql.startsWith('UPDATE `configuracion_archivos`')), false);

    assert.equal(events.at(-2), 'rollback');

});



test('La configuración automática rechaza cambios de cuota y permite otros ajustes', async () => {

    responder = (sql) => {

        if (sql.includes('SUM(')) return [{ bytes: 0 }];

        if (sql.includes('configuracion_archivos') && sql.startsWith('SELECT')) return [{ ...config, almacenamiento_maximo_bytes: 50e9, crecimiento_niveles: [50e9, 100e9, 150e9] }];

    };

    assert.equal((await request('/api/configuracion/archivos', { method: 'PATCH', body: { almacenamiento_maximo_bytes: 200e9 } })).status, 400);

    assert.equal((await request('/api/configuracion/archivos', { method: 'PATCH', body: { dias_papelera: 40 } })).status, 200);

});



test('La protección exige su permiso propio y no se puede modificar por PATCH general', async () => {
    assert.equal((await request('/api/carpetas/CARPETA001/proteccion', { method: 'PATCH', body: { protegida: true } })).status, 403);
    assert.equal((await request('/api/carpetas/CARPETA001', { method: 'PATCH', body: { protegida: true } })).status, 400);
    assert.equal(calls.some(({ sql }) => sql.startsWith('UPDATE')), false);
});

test('Documento dentro de carpeta protegida no se elimina ni se mueve por API', async () => {
    responder = (sql) => {
        if (sql.includes("ambito = 'global'")) return [config];
        if (sql === 'SELECT * FROM carpetas FOR UPDATE') return [{ id_carpeta: 'CARPETA001', nombre: 'Fiscal', sid_carpeta_padre: null, activo: 1, protegida: 1 }];
        if (sql.includes('FROM archivos WHERE id_archivo')) return [{ id_archivo: 'ARCHIVO001', sid_carpeta: 'CARPETA001', activo: 1 }];
    };
    assert.equal((await request('/api/archivos/ARCHIVO001', { method: 'DELETE' })).status, 409);
    assert.equal((await request('/api/archivos/ARCHIVO001', { method: 'PATCH', body: { sid_carpeta: null } })).status, 409);
    assert.equal(calls.some(({ sql }) => sql.startsWith('UPDATE')), false);
    assert.equal(objects.length, 0);
});

test('Vaciar papelera conserva archivos bajo protección heredada sin contactar S3', async () => {
    actor.puede_vaciar_papelera = 1;
    const folders = [{ id_carpeta: 'CARPETA001', nombre: 'Fiscal', sid_carpeta_padre: null, activo: 1, protegida: 1 }, { id_carpeta: 'CARPETA002', nombre: 'Anexos', sid_carpeta_padre: 'CARPETA001', activo: 1, protegida: 0 }];
    const files = [{ id_archivo: 'ARCHIVO001', sid_carpeta: 'CARPETA002', activo: 0 }];
    responder = (sql) => {
        if (sql.includes("ambito = 'global'")) return [config];
        if (sql === 'SELECT * FROM carpetas FOR UPDATE') return folders;
        if (sql === 'SELECT * FROM archivos FOR UPDATE' || sql.includes('FROM archivos WHERE activo = 0')) return files;
        if (sql.includes('FROM carpetas WHERE activo = 0')) return [];
        if (sql.startsWith("SELECT id_archivo AS id, 'archivos'")) return [];
        if (sql.startsWith('SELECT (SELECT COUNT(*) FROM archivos WHERE en_purga')) return [{ total: 0 }];
    };
    const result = await request('/api/archivos/papelera/vaciar', { method: 'POST' });
    assert.equal(result.status, 200);
    assert.equal(result.data.eliminados, 0);
    assert.match(result.data.msg, /protegidos/);
    assert.equal(calls.some(({ sql }) => sql.startsWith('UPDATE')), false);
    assert.equal(objects.length, 0);
});
