import catalogo from '../helpers/catalogos.js';
import { errorHttp, texto, validarActivo, opcional } from '../helpers/validaciones.js';

const permisos = [
    'puede_ver_archivos', 'puede_subir_archivos', 'puede_editar_archivos',
    'puede_eliminar_archivos', 'puede_vaciar_papelera', 'puede_gestionar_carpetas', 'puede_gestionar_categorias',
    'puede_gestionar_usuarios', 'puede_ver_historial', 'puede_gestionar_configuracion',
];

export const { listar, obtener, crear, actualizar, desactivar } = catalogo({
    table: 'roles',
    idField: 'id_rol',
    fields: {
        nombre: (value) => texto(value, 'nombre', 50),
        descripcion: (value) => opcional(value, 'descripcion', 255),
        activo: validarActivo,
        ...Object.fromEntries(permisos.map((key) => [key, validarActivo])),
    },
    defaults: { activo: 1, descripcion: null, ...Object.fromEntries(permisos.map((key) => [key, 0])) },
    beforeWrite: async (req, data) => {
        if (data.id_rol === req.user.sid_rol) throw errorHttp(409, 'Otro administrador debe modificar el rol que estás usando');
    },
});
