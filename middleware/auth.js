import jwt from 'jsonwebtoken';
import { jwtSecret } from '../helpers/jwt.js';
import { query } from '../helpers/dbHelpers.js';
import { errorHttp } from '../helpers/validaciones.js';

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
        if (['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(error.name)) {
            throw errorHttp(401, 'Token inválido o vencido');
        }
        throw error;
    }

    if (typeof decoded.id !== 'string' || !/^[a-zA-Z0-9]{10}$/.test(decoded.id)) throw errorHttp(401, 'Token inválido');
    const [usuario] = await query(
        'SELECT u.id_usuario, u.nombre, u.correo, u.sid_rol, r.nombre AS rol, ' +
        'r.puede_ver_archivos, r.puede_subir_archivos, r.puede_editar_archivos, r.puede_eliminar_archivos, ' +
        'r.puede_gestionar_carpetas, r.puede_gestionar_categorias, r.puede_gestionar_usuarios, ' +
        'r.puede_vaciar_papelera, r.puede_ver_historial, r.puede_gestionar_configuracion ' +
        'FROM usuarios u INNER JOIN roles r ON r.id_rol = u.sid_rol ' +
        'WHERE u.id_usuario = ? AND u.activo = 1 AND r.activo = 1',
        [decoded.id],
    );
    if (!usuario) throw errorHttp(401, 'Usuario o rol no disponible');
    req.user = usuario;
    next();
}
