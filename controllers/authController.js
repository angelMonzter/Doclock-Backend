import { findOne, query, transaction, update } from '../helpers/dbHelpers.js';
import generarJWT from '../helpers/jwt.js';
import { verificarPassword } from '../helpers/password.js';
import registrarHistorial from '../helpers/historial.js';
import { errorHttp, validarCampos, validarCorreo } from '../helpers/validaciones.js';

export const login = async (req, res) => {
    validarCampos(req.body, ['correo', 'password']);
    const correo = validarCorreo(req.body.correo);
    if (typeof req.body.password !== 'string' || !req.body.password || req.body.password.length > 1024) {
        throw errorHttp(400, 'Contraseña requerida');
    }

    const usuario = await findOne('usuarios', 'correo', correo);
    const ok = usuario && await verificarPassword(req.body.password, usuario.password);
    if (!ok) throw errorHttp(401, 'Correo o contraseña incorrectos');

    const rol = await findOne('roles', 'id_rol', usuario.sid_rol);
    if (!usuario.activo || !rol?.activo) throw errorHttp(403, 'Usuario o rol inactivo');

    const token = generarJWT(usuario.id_usuario);
    req.user = usuario;
    await transaction(async (connection) => {
        // Revisa el estado de nuevo dentro de la transacción.
        const [actual] = await query(
            'SELECT u.id_usuario FROM usuarios u INNER JOIN roles r ON r.id_rol = u.sid_rol ' +
            'WHERE u.id_usuario = ? AND u.activo = 1 AND r.activo = 1 FOR UPDATE',
            [usuario.id_usuario], connection,
        );
        if (!actual) throw errorHttp(403, 'Usuario o rol inactivo');
        await update('usuarios', { ultimo_acceso: new Date() }, 'id_usuario', usuario.id_usuario, connection);
        await registrarHistorial(req, {
            accion: 'iniciar_sesion', entidad: 'usuarios', id: usuario.id_usuario,
            descripcion: 'Inicio de sesión',
        }, connection);
    });

    const { password, ...perfil } = usuario;
    res.json({ token, perfil: { ...perfil, rol: rol.nombre, permisos: Object.fromEntries(
        Object.entries(rol).filter(([key]) => key.startsWith('puede_')),
    ) } });
};

export const perfil = (req, res) => res.json(req.user);
