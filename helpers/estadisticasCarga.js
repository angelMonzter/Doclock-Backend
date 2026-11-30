import { insert } from './dbHelpers.js';

let advertido = false;

// El histórico estadístico no debe impedir cargas existentes antes de activar la migración.
// La migración reconstruye estos eventos desde las versiones conservadas.
export async function registrarEstadisticaCarga(data, connection) {
    try {
        await insert('estadisticas_cargas', data, connection);
    } catch (error) {
        if (error.code !== 'ER_NO_SUCH_TABLE') throw error;
        if (!advertido) {
            console.warn(
                'Estadísticas pendientes: ejecuta backend/scripts/preparar-evolucion.js durante el despliegue. Las versiones se siguen conservando.',
            );
            advertido = true;
        }
    }
}
