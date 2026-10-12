import catalogo from '../helpers/catalogos.js';
import { texto, validarActivo, color, opcional } from '../helpers/validaciones.js';

export const { listar, obtener, crear, actualizar, desactivar } = catalogo({
    table: 'categorias',
    idField: 'id_categoria',
    fields: {
        nombre: (value) => texto(value, 'nombre', 150),
        descripcion: (value) => opcional(value, 'descripcion', 500),
        color: (value) => value == null ? null : color(value),
        activo: validarActivo,
    },
    defaults: { activo: 1, descripcion: null, color: null },
});
