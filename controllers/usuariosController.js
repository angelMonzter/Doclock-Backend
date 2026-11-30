import { find, findOne, insert, query, remove, transaction, update } from '../helpers/dbHelpers.js';
import { autorizarDesactivacion } from '../helpers/permisosEliminacion.js';
import generarId from '../helpers/generarId.js';
import registrarHistorial from '../helpers/historial.js';
import { hashPassword } from '../helpers/password.js';
import {
    errorHttp,
    paginacion,
    texto,
    validarActivo,
    validarCampos,
    validarCorreo,
    validarId,
    validarPassword,
} from '../helpers/validaciones.js';
import { listadoPaginado } from '../helpers/listadoPaginado.js';

const sinPassword = ({ password, ...usuario }) => usuario;

const datosUsuario = async (body, parcial = false) => {
    validarCampos(body, ['nombre', 'correo', 'password', 'sid_rol', 'activo']);
    const data = {};
    if (!parcial || body.nombre !== undefined) data.nombre = texto(body.nombre, 'nombre', 150);
    if (!parcial || body.correo !== undefined) data.correo = validarCorreo(body.correo);
    if (!parcial || body.sid_rol !== undefined) data.sid_rol = validarId(body.sid_rol);
    if (!parcial || body.password !== undefined) data.password = await hashPassword(validarPassword(body.password));
    if (body.activo !== undefined) data.activo = validarActivo(body.activo);
    if (!Object.keys(data).length) throw errorHttp(400, 'No hay datos para actualizar');
    return data;
};

const revisarRol = async (id, connection) => {
    const [rol] = await query('SELECT id_rol FROM roles WHERE id_rol = ? AND activo = 1 FOR UPDATE', [id], connection);
    if (!rol) throw errorHttp(400, 'El rol no existe o está inactivo');
};

export const listar = async (req, res) => {
    if (req.query.paginated === '1') {
        return res.json(
            await listadoPaginado(req, {
                table: 'vista_usuarios',
                idField: 'id_usuario',
                searchFields: ['nombre', 'correo', 'rol'],
            }),
        );
    }
    //code mode usuarios: orden estable para recorrer páginas desde la tabla del frontend.
    res.json(await find('vista_usuarios', { ...paginacion(req), orderBy: 'fecha_creacion DESC, id_usuario ASC' }));
};

export const obtener = async (req, res) => {
    const usuario = await findOne('vista_usuarios', 'id_usuario', validarId(req.params.id));
    if (!usuario) throw errorHttp(404, 'Usuario no encontrado');
    res.json(usuario);
};

export const crear = async (req, res) => {
    const data = await datosUsuario(req.body);
    const id_usuario = generarId();
    await transaction(async (connection) => {
        await revisarRol(data.sid_rol, connection);
        await insert('usuarios', { id_usuario, ...data }, connection);
        await registrarHistorial(
            req,
            {
                accion: 'crear',
                entidad: 'usuarios',
                id: id_usuario,
                descripcion: 'Usuario creado',
                despues: sinPassword(data),
            },
            connection,
        );
    });
    res.status(201).json({ msg: 'Usuario creado', id_usuario });
};

export const actualizar = async (req, res) => {
    const id = validarId(req.params.id);
    const data = await datosUsuario(req.body, true);
    if (id === req.user.id_usuario && (data.activo === 0 || (data.sid_rol && data.sid_rol !== req.user.sid_rol))) {
        throw errorHttp(409, 'No puedes desactivar tu cuenta ni cambiar tu propio rol');
    }
    await transaction(async (connection) => {
        if (data.sid_rol) await revisarRol(data.sid_rol, connection);
        const [antes] = await query('SELECT * FROM usuarios WHERE id_usuario = ? FOR UPDATE', [id], connection);
        if (!antes) throw errorHttp(404, 'Usuario no encontrado');
        autorizarDesactivacion(req, 'usuarios', antes, data);
        await update('usuarios', data, 'id_usuario', id, connection);
        await registrarHistorial(
            req,
            {
                accion: 'actualizar',
                entidad: 'usuarios',
                id,
                descripcion: 'Usuario actualizado',
                antes: sinPassword(antes),
                despues: { ...sinPassword(data), ...(data.password ? { password_modificada: true } : {}) },
            },
            connection,
        );
    });
    res.json({ msg: 'Usuario actualizado' });
};

export const eliminar = async (req, res) => {
    const id = validarId(req.params.id);
    if (id === req.user.id_usuario) throw errorHttp(409, 'No puedes eliminar tu propia cuenta');
    await transaction(async (connection) => {
        const [antes] = await query('SELECT * FROM usuarios WHERE id_usuario = ? FOR UPDATE', [id], connection);
        if (!antes) throw errorHttp(404, 'Usuario no encontrado');
        await remove('usuarios', 'id_usuario', id, connection);
        await registrarHistorial(req, {
            accion: 'eliminar', entidad: 'usuarios', id,
            descripcion: 'Usuario eliminado', antes: sinPassword(antes), despues: null,
        }, connection);
    });
    res.json({ msg: 'Usuario eliminado' });
};
