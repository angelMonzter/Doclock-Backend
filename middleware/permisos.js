import { errorHttp } from '../helpers/validaciones.js';

export default function permisos(...opciones) {
    return (req, res, next) => {
        if (!req.user) return next(errorHttp(401, 'Autenticación requerida'));
        if (!opciones.some((permiso) => Number(req.user[permiso]) === 1)) {
            return next(errorHttp(403, 'No tienes permiso para esta operación'));
        }
        next();
    };
}
