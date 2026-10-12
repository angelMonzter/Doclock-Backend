import catalogo from '../helpers/catalogos.js';
import { errorHttp, texto, validarActivo, opcional } from '../helpers/validaciones.js';

export const { listar, obtener, crear, actualizar, desactivar } = catalogo({
    table: 'tipos_archivo_permitidos',
    idField: 'id_tipo_archivo',
    fields: {
        tipo_mime: (value) => {
            const mime = texto(value, 'tipo_mime', 150).toLowerCase();
            if (!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(mime)) throw errorHttp(400, 'MIME no válido');
            return mime;
        },
        extensiones: (value) => {
            if (!Array.isArray(value) || !value.length || value.some((ext) => typeof ext !== 'string' || !/^[a-z0-9]{1,10}$/.test(ext))) {
                throw errorHttp(400, 'extensiones debe ser un arreglo de extensiones en minúsculas, sin punto');
            }
            return JSON.stringify([...new Set(value)]);
        },
        descripcion: (value) => opcional(value, 'descripcion', 150),
        activo: validarActivo,
    },
    defaults: { activo: 1, descripcion: null },
});
