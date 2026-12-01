import jwt from 'jsonwebtoken';
import { jwtSecret } from '../helpers/jwt.js';
import { query } from '../helpers/dbHelpers.js';
import { errorHttp } from '../helpers/validaciones.js';
import { permisosEliminacion } from '../helpers/permisosEliminacion.js';

export default async function auth(req, res, next) {
    const match = /^Bearer ([^\s]+)$/i.exec(req.headers.authorization || '');
    if (!match) throw errorHttp(401, 'Se requiere un token Bearer');

    let decoded;
    try {
        decoded = jwt.verify(match[1], jwtSecret(), {
            algorithms: ['HS256'],
            issuer: 'sistema-documentos',
            audience: 'sistema-documentos-api',
        });
    } catch (error) {
        if (
            [
                'JsonWebTokenError',
                'TokenExpiredError',
                'NotBeforeError',
            ].includes(error.name)
        ) {
            throw errorHttp(401, 'Token inválido o vencido');
        }
        throw error;
    }

    if (typeof decoded.id !== 'string' || !/^[a-zA-Z0-9]{10}$/.test(decoded.id))
        throw errorHttp(401, 'Token inválido');
    const [usuario] = await query(
        // r.* admite roles anteriores a la migración. Solo se publica el perfil permitido más abajo.
        'SELECT r.*, u.id_usuario, u.nombre AS nombre_usuario, u.correo, u.sid_rol, r.nombre AS rol, ' +
            'r.puede_ver_archivos ' +
            'FROM usuarios u INNER JOIN roles r ON r.id_rol = u.sid_rol ' +
            'WHERE u.id_usuario = ? AND u.activo = 1 AND r.activo = 1',
        [decoded.id],
    );
    if (!usuario) throw errorHttp(401, 'Usuario o rol no disponible');
    req.user = {
        ...Object.fromEntries(
            Object.values(permisosEliminacion).map((key) => [key, 0]),
        ),
        puede_vaciar_papelera: 0,
        puede_eliminar_carpetas: 0,
        puede_proteger_carpetas: 0,
        ...Object.fromEntries(
            Object.entries(usuario).filter(([key]) => key.startsWith('puede_')),
        ),
        id_usuario: usuario.id_usuario,
        nombre: usuario.nombre_usuario ?? usuario.nombre,
        correo: usuario.correo,
        sid_rol: usuario.sid_rol,
        rol: usuario.rol,
        maximo_archivo_bytes: usuario.maximo_archivo_bytes ?? null,
    };
    next();
}
