import test from 'node:test';
import assert from 'node:assert/strict';
import { planPapelera, clavePapelera } from '../helpers/planPapelera.js';
const folder = (id, parent = null, extra = {}) => ({
    id_carpeta: id,
    sid_carpeta_padre: parent,
    nombre: id,
    activo: 0,
    ...extra,
});
const file = (id, parent = null, extra = {}) => ({
    id_archivo: id,
    sid_carpeta: parent,
    titulo: id,
    activo: 0,
    ...extra,
});
test('selección de carpeta fija el alcance y ordena archivos antes de hijos y padres', () => {
    const result = planPapelera(
        [folder('root'), folder('child', 'root')],
        [file('one', 'child'), file('outside')],
        ['carpetas:root'],
    );
    assert.deepEqual(result.items.map(clavePapelera), [
        'archivos:one',
        'carpetas:child',
        'carpetas:root',
    ]);
    assert.equal(result.items[0].path, 'root / child');
});
test('omite protección heredada y ancestros con contenido activo sin omitir archivos independientes', () => {
    const result = planPapelera(
        [folder('root'), folder('child', 'root', { protegida: 1 })],
        [file('one', 'child'), file('outside')],
    );
    assert.equal(
        result.items.find((item) => item.id === 'outside').blocked,
        false,
    );
    assert.equal(result.items.filter((item) => item.blocked).length, 3);
    assert.equal(
        planPapelera([folder('root')], [file('active', 'root', { activo: 1 })])
            .items[0].blocked,
        true,
    );
});
test('la revisión cambia si cambia el contenido o la protección', () => {
    const initial = planPapelera([folder('root')], [file('one', 'root')]);
    assert.notEqual(
        initial.revision,
        planPapelera([folder('root')], [file('two', 'root')]).revision,
    );
    assert.notEqual(
        initial.revision,
        planPapelera(
            [folder('root', null, { protegida: 1 })],
            [file('one', 'root')],
        ).revision,
    );
});
test('incluye pendientes previos para recuperarlos y no incluye elementos activos', () => {
    const result = planPapelera(
        [],
        [
            file('pending', null, { en_purga: 1 }),
            file('active', null, { activo: 1 }),
        ],
    );
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].pending, true);
});
