import catalogo from '../helpers/catalogos.js';
import { find } from '../helpers/dbHelpers.js';
import { texto, validarActivo, opcion, opcional, paginacion } from '../helpers/validaciones.js';

export const { listar, obtener, crear, actualizar, desactivar } = catalogo({
    table: 'mensajes_sistema',
    idField: 'id_mensaje',
    fields: {
        codigo: (value) => texto(value, 'codigo', 100),
        contexto: (value) => texto(value, 'contexto', 50),
        titulo: (value) => texto(value, 'titulo', 150),
        contenido: (value) => texto(value, 'contenido', 16000),
        tipo: (value) => opcion(value, ['informacion', 'exito', 'advertencia', 'error', 'confirmacion']),
        texto_boton_principal: (value) => texto(value, 'texto_boton_principal', 80),
        texto_boton_secundario: (value) => opcional(value, 'texto_boton_secundario', 80),
        permite_cerrar: validarActivo,
        activo: validarActivo,
    },
    defaults: { tipo: 'informacion', texto_boton_principal: 'Aceptar', texto_boton_secundario: null, permite_cerrar: 1, activo: 1 },
});

export const activos = async (req, res) => res.json(await find('vista_mensajes_activos', paginacion(req)));
