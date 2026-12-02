import { createHash } from 'node:crypto';
import { arbolCarpetas } from './arbolCarpetas.js';

export const clavePapelera = (item) => `${item.kind}:${item.id}`;

export function planPapelera(folders, files, selection = null) {
    const tree = arbolCarpetas(folders);
    const wanted = selection && new Set(selection);
    if (wanted) {
        for (const folder of folders) {
            if (!wanted.has(`carpetas:${folder.id_carpeta}`)) continue;
            const branch = new Set(
                tree.rama(folder.id_carpeta).map((row) => row.id_carpeta),
            );
            for (const id of branch) wanted.add(`carpetas:${id}`);
            for (const file of files)
                if (branch.has(file.sid_carpeta))
                    wanted.add(`archivos:${file.id_archivo}`);
        }
    }
    const path = (id) => {
        const names = [],
            seen = new Set();
        while (id) {
            if (seen.has(id)) throw new Error('Jerarquía inválida');
            seen.add(id);
            const row = tree.porId.get(id);
            if (!row) break;
            names.unshift(row.nombre);
            id = row.sid_carpeta_padre;
        }
        return names.join(' / ') || 'Raíz';
    };
    const items = [];
    for (const [kind, rows] of [
        ['archivos', files],
        ['carpetas', folders],
    ]) {
        for (const row of rows) {
            const id = kind === 'archivos' ? row.id_archivo : row.id_carpeta;
            if (
                Number(row.activo) !== 0 ||
                (wanted && !wanted.has(`${kind}:${id}`))
            )
                continue;
            const parent =
                kind === 'archivos' ? row.sid_carpeta : row.sid_carpeta_padre;
            const branch = kind === 'carpetas' ? tree.rama(id) : [];
            const ids = new Set(branch.map((folder) => folder.id_carpeta));
            const blocked =
                tree.proteccion(kind === 'carpetas' ? id : parent) ||
                branch.some(
                    (folder) =>
                        Number(folder.protegida) === 1 ||
                        Number(folder.activo) === 1,
                ) ||
                files.some(
                    (file) =>
                        ids.has(file.sid_carpeta) && Number(file.activo) === 1,
                );
            items.push({
                id,
                kind,
                name: row.titulo ?? row.nombre,
                path: path(parent),
                deletedAt: row.fecha_eliminacion,
                deletedBy: row.deletedBy ?? row.sid_usuario_eliminacion,
                bytes: Number(row.bytes ?? 0),
                versions: Number(row.versions ?? 0),
                batchRoot: row.raiz_eliminacion ?? null,
                blocked: Boolean(blocked),
                pending: Number(row.en_purga) === 1,
                depth: path(parent).split(' / ').length,
            });
        }
    }
    items.sort(
        (a, b) =>
            (a.kind === b.kind
                ? b.depth - a.depth
                : a.kind === 'archivos'
                  ? -1
                  : 1) || clavePapelera(a).localeCompare(clavePapelera(b)),
    );
    const revision = createHash('sha256')
        .update(JSON.stringify({ items, folders, files }))
        .digest('hex');
    return { items, revision };
}
