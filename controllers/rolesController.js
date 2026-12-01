import catalogo from '../helpers/catalogos.js';
import {
    errorHttp,
    texto,
    validarActivo,
    opcional,
} from '../helpers/validaciones.js';

import { validarLimiteRol } from '../helpers/politicaCarga.js';
import { query } from '../helpers/dbHelpers.js';

const permisos = [
    'puede_ver_archivos',
    'puede_subir_archivos',
    'puede_editar_archivos',
    'puede_eliminar_archivos',
    'puede_vaciar_papelera',
    'puede_eliminar_carpetas',
    'puede_proteger_carpetas',
    'puede_gestionar_carpetas',
    'puede_gestionar_categorias',
    'puede_gestionar_usuarios',
    'puede_ver_historial',
    'puede_gestionar_configuracion',
];

export const { listar, obtener, crear, actualizar, eliminar } = catalogo({
    table: 'roles',
    idField: 'id_rol',
    fields: {
        nombre: (value) => texto(value, 'nombre', 50),
        descripcion: (value) => opcional(value, 'descripcion', 255),
        activo: validarActivo,
        maximo_archivo_bytes: validarLimiteRol,
        ...Object.fromEntries(permisos.map((key) => [key, validarActivo])),
    },
    defaults: {
        maximo_archivo_bytes: null,
        activo: 1,
        descripcion: null,
        ...Object.fromEntries(permisos.map((key) => [key, 0])),
    },
    beforeDelete: async (req, data, connection) => {
        const users = await query(
            'SELECT id_usuario FROM usuarios WHERE sid_rol = ? FOR UPDATE',
            [data.id_rol],
            connection,
        );
        if (users.length)
            throw errorHttp(
                409,
                'Reasigna los usuarios antes de eliminar su rol',
            );
    },
    beforeWrite: async (req, data, connection) => {
        if (data.activo === 0) {
            const users = await query(
                'SELECT id_usuario FROM usuarios WHERE sid_rol = ? AND activo = 1 FOR UPDATE',
                [data.id_rol],
                connection,
            );
            if (users.length)
                throw errorHttp(
                    409,
                    'Reasigna los usuarios activos antes de desactivar su rol',
                );
        }
        if (data.id_rol === req.user.sid_rol)
            throw errorHttp(
                409,
                'Otro administrador debe modificar el rol que estás usando',
            );
    },
});
