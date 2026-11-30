import { query, update } from './dbHelpers.js';
import { configuracionArchivos } from './documentos.js';
import registrarHistorial from './historial.js';
import { errorHttp } from './validaciones.js';

// Agregar un nivel exige habilitarlo aquí y en crecimiento_niveles de la BD.
export const NIVELES_ALMACENAMIENTO = [50_000_000_000, 100_000_000_000, 150_000_000_000];
export const UMBRAL_AMPLIACION = 90;
const json = (value) => typeof value === 'string' ? JSON.parse(value) : value;

export function nivelesConfigurados(config) {
    const configured = json(config.crecimiento_niveles ?? null);
    if (!Array.isArray(configured)) return [];
    return NIVELES_ALMACENAMIENTO.filter((level) => configured.includes(level));
}

export function calcularCapacidad(actual, ocupacion, niveles) {
    let capacity = BigInt(actual);
    for (const level of niveles) {
        if (BigInt(level) > capacity && ocupacion * 100n >= capacity * BigInt(UMBRAL_AMPLIACION)) {
            capacity = BigInt(level);
        }
    }
    return capacity;
}

export async function bytesReservados(connection, excluir = '') {
    const rows = await query(
        'SELECT metadata FROM cargas_reanudables WHERE resultado IS NULL AND expira > UTC_TIMESTAMP() AND id_carga <> ?' + (connection ? ' FOR UPDATE' : ''),
        [excluir], connection,
    );
    return rows.reduce((total, row) => total + json(row.metadata).files.reduce((sum, file) => sum + BigInt(file.size), 0n), 0n);
}

// El llamador debe estar en una transacción. La fila global serializa todas las reservas y cargas.
export async function asegurarCapacidad(req, config, bytes, connection) {
    const niveles = nivelesConfigurados(config);
    if (niveles.length) config = await configuracionArchivos(connection, true);
    if (config.almacenamiento_maximo_bytes === null) return;
    const [uso] = await query('SELECT COALESCE(SUM(tamano_bytes), 0) AS bytes FROM archivos_versiones' + (niveles.length ? ' FOR UPDATE' : ''), [], connection);
    const reserved = niveles.length ? await bytesReservados(connection, req.uploadSessionId) : 0n;
    const ocupacion = BigInt(uso.bytes) + reserved + BigInt(bytes);
    const antes = BigInt(config.almacenamiento_maximo_bytes);
    const despues = calcularCapacidad(antes, ocupacion, nivelesConfigurados(config));
    if (ocupacion > despues) throw errorHttp(409, 'No hay capacidad disponible');
    if (despues === antes) return;
    const evento = { fromBytes: Number(antes), toBytes: Number(despues), at: new Date().toISOString() };
    const cambios = { almacenamiento_maximo_bytes: Number(despues), ultima_ampliacion: JSON.stringify(evento) };
    await update('configuracion_archivos', cambios, 'id_configuracion', config.id_configuracion, connection);
    await registrarHistorial(req, {
        accion: 'actualizar', entidad: 'configuracion_archivos', id: config.id_configuracion,
        antes: { almacenamiento_maximo_bytes: Number(antes) }, despues: { ...cambios, motivo: 'Ampliación automática al 90 % de ocupación, incluidas cargas pendientes' },
    }, connection);
}

export function estadoCrecimiento(config, reservados = 0n) {
    const niveles = nivelesConfigurados(config);
    if (!niveles.length || config.almacenamiento_maximo_bytes === null) return null;
    const actual = Number(config.almacenamiento_maximo_bytes);
    return {
        nextBytes: niveles.find((level) => level > actual) ?? null,
        maxBytes: Math.max(actual, ...niveles), threshold: UMBRAL_AMPLIACION,
        reservedBytes: Number(reservados), lastExpansion: json(config.ultima_ampliacion ?? null),
    };
}
