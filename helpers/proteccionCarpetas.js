import { query } from './dbHelpers.js';
import { arbolCarpetas, exigirSinProteccion } from './arbolCarpetas.js';

// El llamador debe adquirir primero configuracionArchivos(connection, true).
export async function cargarArbol(connection) {
    return arbolCarpetas(
        await query('SELECT * FROM carpetas FOR UPDATE', [], connection),
    );
}

export async function verificarOrigen(
    id,
    connection,
    incluirDescendientes = false,
) {
    if (!id) return;
    exigirSinProteccion(
        await cargarArbol(connection),
        id,
        incluirDescendientes,
    );
}
