import { errorHttp } from './validaciones.js';

// Se conserva la columna existente: un único permiso para todas las eliminaciones ordinarias.
// El acceso/gestión del módulo y la purga definitiva mantienen sus controles propios.
export const permisosEliminacion = {
    usuarios: 'puede_eliminar_archivos',
    roles: 'puede_eliminar_archivos',
    categorias: 'puede_eliminar_archivos',
    carpetas: 'puede_eliminar_archivos',
    tipos_archivo_permitidos: 'puede_eliminar_archivos',
    mensajes_sistema: 'puede_eliminar_archivos',
};

// Protege también PATCH/PUT: desactivar no puede eludir el permiso de DELETE.
export function autorizarDesactivacion(req, table, before, data) {
    if (Number(before.activo) === 1 && data.activo === 0 && Number(req.user[permisosEliminacion[table]]) !== 1) {
        throw errorHttp(403, 'Tu rol no permite eliminar registros de este módulo');
    }
}
