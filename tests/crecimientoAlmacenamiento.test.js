import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import db from '../config/db.js';
import { asegurarCapacidad, calcularCapacidad, nivelesConfigurados, estadoCrecimiento, NIVELES_ALMACENAMIENTO as levels } from '../helpers/crecimientoAlmacenamiento.js';
after(() => db.promise().end());
const GB = 1_000_000_000;
const config = () => ({ id_configuracion: 'CFGARCH001', almacenamiento_maximo_bytes: 50 * GB, crecimiento_niveles: levels });
const req = { user: { id_usuario: 'USUARIO001', nombre: 'Prueba' } };

test('umbrales exactos, saltos y tope sin reducción', () => {
    for (const [capacity, used, expected] of [[50, 44.999, 50], [50,45,100], [100,90,150], [150,135,150], [150,151,150], [100,1,100], [50,95,150]]) {
        assert.equal(calcularCapacidad(capacity * GB, BigInt(used * GB), levels), BigInt(expected * GB));
    }
    assert.deepEqual(nivelesConfigurados({ crecimiento_niveles: JSON.stringify([...levels, 200 * GB]) }), levels);
    assert.equal(estadoCrecimiento({ ...config(), almacenamiento_maximo_bytes: 150 * GB }).nextBytes, null);
});
function connection(state) {
    return { query(sql, values, callback) {
        try {
            if (sql.includes('SELECT * FROM configuracion_archivos')) {
                assert.ok(sql.endsWith('FOR UPDATE'));
                return callback(null, [{ ...state.config }]);
            }
            if (sql.includes('SUM(tamano_bytes)')) return callback(null, [{ bytes: state.used }]);
            if (sql.startsWith('SELECT metadata')) return callback(null, state.reservations.filter(r => r.id !== values[0]).map(r => ({ metadata: JSON.stringify({ files: [{ size: r.bytes }] }) })));
            if (sql.startsWith('UPDATE')) { state.config.almacenamiento_maximo_bytes = values[0]; state.config.ultima_ampliacion = values[1]; state.updates++; }
            if (sql.startsWith('INSERT')) state.histories++;
            callback(null, { affectedRows: 1 });
        } catch(error) { callback(error); }
    } };
}
test('reserva dispara ampliación persistida una sola vez incluso con config anterior', async () => {
    const state = { config: config(), used: 43 * GB, reservations: [{ id: 'other', bytes: GB }], updates: 0, histories: 0 };
    const conn = connection(state);
    await asegurarCapacidad(req, config(), GB, conn);
    await asegurarCapacidad(req, config(), GB, conn);
    assert.equal(state.config.almacenamiento_maximo_bytes, 100 * GB);
    assert.equal(state.updates, 1);
    assert.equal(state.histories, 1);
    assert.equal(estadoCrecimiento(state.config).lastExpansion.toBytes, 100 * GB);
});
test('excluye la reserva propia y rechaza exceso del último nivel sin escribir', async () => {
    const state = { config: { ...config(), almacenamiento_maximo_bytes: 150 * GB }, used: 149 * GB, reservations: [{ id: 'own', bytes: GB }], updates: 0, histories: 0 };
    const conn = connection(state);
    await asegurarCapacidad({ ...req, uploadSessionId: 'own' }, state.config, GB, conn);
    await assert.rejects(asegurarCapacidad(req, state.config, GB, conn), { status: 409 });
    assert.equal(state.updates, 0);
});
