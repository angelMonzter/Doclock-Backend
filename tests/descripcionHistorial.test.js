import test from 'node:test';
import assert from 'node:assert/strict';
import { descripcionHistorial } from '../helpers/descripcionHistorial.js';

test('El historial incluye actor, archivo y diferencia papelera de borrado definitivo', () => {
    const event = { entidad: 'archivos', antes: { titulo: 'Informe' } };
    assert.equal(
        descripcionHistorial('Ana', { ...event, accion: 'eliminar' }),
        'Ana envió el archivo «Informe» a la papelera.',
    );
    assert.equal(
        descripcionHistorial('Ana', {
            ...event,
            accion: 'eliminar_definitivamente',
        }),
        'Ana eliminó el archivo «Informe» de la papelera; ya no se puede restaurar.',
    );
});

test('Una descarga solicitada no se describe como completada', () => {
    assert.equal(
        descripcionHistorial('Ana', {
            entidad: 'archivos',
            accion: 'solicitar_descarga',
            nombre: 'Informe',
        }),
        'Ana solicitó descargar el archivo «Informe».',
    );
});
