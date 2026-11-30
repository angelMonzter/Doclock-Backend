import { find, findOne, insert, query, remove, transaction, update } from './dbHelpers.js';
import { autorizarDesactivacion } from './permisosEliminacion.js';
import generarId from './generarId.js';
import registrarHistorial from './historial.js';
import { errorHttp, paginacion, validarCampos, validarId } from './validaciones.js';
import { listadoPaginado } from './listadoPaginado.js';

// Reutilizado solo por los catálogos declarados en código; no acepta tablas desde HTTP.
export default function catalogo({ table, idField, fields, defaults = {}, beforeWrite, beforeDelete }) {
    const validar = (body, parcial) => {
        validarCampos(body, Object.keys(fields));
        const data = parcial ? {} : { ...defaults };
        for (const [field, rule] of Object.entries(fields)) {
            if (body[field] !== undefined) data[field] = rule(body[field]);
        }
        if (!parcial) {
            for (const [field, rule] of Object.entries(fields)) {
                if (data[field] === undefined) data[field] = rule(undefined);
            }
        }
        if (!Object.keys(data).length) throw errorHttp(400, 'No hay datos para actualizar');
        return data;
    };

    const actualizar = async (req, res) => {
        const id = validarId(req.params.id);
        const data = validar(req.body, true);
        await transaction(async (connection) => {
            const [antes] = await query(
                'SELECT * FROM ' + table + ' WHERE ' + idField + ' = ? FOR UPDATE',
                [id],
                connection,
            );
            if (!antes) throw errorHttp(404, 'Registro no encontrado');
            autorizarDesactivacion(req, table, antes, data);
            if (beforeWrite) await beforeWrite(req, { ...antes, ...data }, connection);
            await update(table, data, idField, id, connection);
            await registrarHistorial(
                req,
                {
                    accion: 'actualizar',
                    entidad: table,
                    id,
                    descripcion: 'Actualización de ' + table,
                    antes,
                    despues: data,
                },
                connection,
            );
        });
        res.json({ msg: 'Registro actualizado' });
    };

    return {
        //code mode control: desempate estable para recorrer todas las páginas.
        listar: async (req, res) => {
            if (req.query.paginated === '1' && ['categorias', 'roles'].includes(table)) {
                return res.json(
                    await listadoPaginado(req, { table, idField, searchFields: ['nombre', 'descripcion'] }),
                );
            }
            res.json(await find(table, { ...paginacion(req), orderBy: 'fecha_creacion DESC, ' + idField + ' ASC' }));
        },
        obtener: async (req, res) => {
            const row = await findOne(table, idField, validarId(req.params.id));
            if (!row) throw errorHttp(404, 'Registro no encontrado');
            res.json(row);
        },
        crear: async (req, res) => {
            const data = validar(req.body, false);
            const id = generarId();
            await transaction(async (connection) => {
                if (beforeWrite) await beforeWrite(req, { [idField]: id, ...data }, connection);
                await insert(table, { [idField]: id, ...data }, connection);
                await registrarHistorial(
                    req,
                    {
                        accion: 'crear',
                        entidad: table,
                        id,
                        descripcion: 'Creación de ' + table,
                        despues: data,
                    },
                    connection,
                );
            });
            res.status(201).json({ msg: 'Registro creado', [idField]: id });
        },
        actualizar,
        eliminar: async (req, res) => {
            const id = validarId(req.params.id);
            await transaction(async (connection) => {
                const [antes] = await query(
                    'SELECT * FROM ' + table + ' WHERE ' + idField + ' = ? FOR UPDATE',
                    [id], connection,
                );
                if (!antes) throw errorHttp(404, 'Registro no encontrado');
                if (beforeWrite) await beforeWrite(req, { ...antes, activo: 0 }, connection);
                if (beforeDelete) await beforeDelete(req, antes, connection);
                await remove(table, idField, id, connection);
                await registrarHistorial(req, {
                    accion: 'eliminar', entidad: table, id,
                    descripcion: 'Eliminaci�n de ' + table, antes, despues: null,
                }, connection);
            });
            res.json({ msg: 'Registro eliminado' });
        },
    };
}
