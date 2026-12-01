import { createHash } from 'node:crypto';
import { errorHttp } from './validaciones.js';

// Índice reutilizado por eliminación, movimiento, restauración y purga.
export function arbolCarpetas(rows) {
    const porId = new Map(rows.map((row) => [row.id_carpeta, row]));
    const hijos = new Map();
    for (const row of rows) {
        const list = hijos.get(row.sid_carpeta_padre) ?? [];
        list.push(row);
        hijos.set(row.sid_carpeta_padre, list);
    }
    const rama = (id) => {
        const result = [];
        const pendientes = [id];
        const visitadas = new Set();
        while (pendientes.length) {
            const actual = pendientes.pop();
            if (visitadas.has(actual))
                throw errorHttp(409, 'Jerarquía de carpetas inválida');
            visitadas.add(actual);
            const row = porId.get(actual);
            if (!row)
                throw errorHttp(
                    409,
                    'No se pudo verificar la jerarquía de carpetas',
                );
            result.push(row);
            pendientes.push(
                ...(hijos.get(actual) ?? []).map((child) => child.id_carpeta),
            );
        }
        return result;
    };
    const proteccion = (id) => {
        const visitadas = new Set();
        while (id) {
            if (visitadas.has(id))
                throw errorHttp(409, 'Jerarquía de carpetas inválida');
            visitadas.add(id);
            const row = porId.get(id);
            if (!row)
                throw errorHttp(
                    409,
                    'No se pudo verificar la carpeta de origen',
                );
            if (Number(row.protegida) === 1) return row;
            id = row.sid_carpeta_padre;
        }
        return null;
    };
    return { porId, rama, proteccion };
}

export function exigirSinProteccion(tree, id, incluirDescendientes = false) {
    const protectedFolder =
        tree.proteccion(id) ||
        (incluirDescendientes &&
            tree.rama(id).find((row) => Number(row.protegida) === 1));
    if (protectedFolder) {
        throw errorHttp(
            409,
            `La carpeta «${protectedFolder.nombre}» está protegida. Desprotégela antes de eliminar o mover su contenido.`,
        );
    }
}

export function resumenEliminacion(tree, id, files) {
    const folders = tree.rama(id);
    const ids = new Set(folders.map((row) => row.id_carpeta));
    const documents = files.filter((row) => ids.has(row.sid_carpeta));
    const protectedFolder =
        tree.proteccion(id) ||
        folders.find((row) => Number(row.protegida) === 1);
    const signature = [
        ...folders.map((row) => [
            'folder',
            row.id_carpeta,
            row.sid_carpeta_padre,
            row.nombre,
            row.activo,
            row.protegida,
            row.en_purga,
        ]),
        ...documents.map((row) => [
            'file',
            row.id_archivo,
            row.sid_carpeta,
            row.titulo,
            row.activo,
            row.en_purga,
        ]),
    ].sort((a, b) => String(a[1]).localeCompare(String(b[1])));
    return {
        nombre: tree.porId.get(id).nombre,
        archivos: documents.filter((row) => Number(row.activo) === 1).length,
        subcarpetas: folders.filter(
            (row) => row.id_carpeta !== id && Number(row.activo) === 1,
        ).length,
        protegida: protectedFolder?.nombre ?? null,
        revision: createHash('sha256')
            .update(JSON.stringify(signature))
            .digest('hex'),
    };
}
