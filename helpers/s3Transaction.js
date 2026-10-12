import { transaction } from './dbHelpers.js';
import { subirObjeto, copiarObjeto, eliminarObjeto } from './almacenamiento.js';

//code mode S3: MySQL y S3 no comparten transacción. Solo se limpian versiones conocidas.
export const conS3 = async (callback) => {
    const created = [];
    const obsolete = [];
    const upload = async (key, body, mime) => {
        const entry = { key, version: null };
        created.push(entry);
        entry.version = await subirObjeto(key, body, mime);
        return entry.version;
    };
    const copy = async (source, destination, version) => {
        if (source === destination) return version;
        const entry = { key: destination, version: null };
        created.push(entry);
        entry.version = await copiarObjeto(source, destination, version);
        obsolete.push({ key: source, version });
        return entry.version;
    };
    const clean = async (entries) => {
        for (const entry of entries) {
            if (!entry.version) {
                console.error('Reconciliación S3 pendiente; versión desconocida:', entry.key);
                continue;
            }
            try { await eliminarObjeto(entry.key, entry.version); }
            catch { console.error('Limpieza S3 pendiente:', entry.key, entry.version); }
        }
    };
    let result;
    try {
        result = await transaction((connection) => callback(connection, { upload, copy }));
    } catch (error) {
        if (!error.commitUncertain) await clean(created);
        else console.error('COMMIT incierto; revisar objetos S3:', created);
        throw error;
    }
    await clean(obsolete);
    return result;
};
