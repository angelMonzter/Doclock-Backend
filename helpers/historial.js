import generarId from './generarId.js';
import { insert } from './dbHelpers.js';
import { descripcionHistorial } from './descripcionHistorial.js';

export default function registrarHistorial(req, evento, connection) {
    return insert('historial', {
        id_historial: generarId(),
        sid_usuario: req.user.id_usuario,
        nombre_usuario: req.user.nombre,
        accion: evento.accion,
        entidad: evento.entidad,
        sid_entidad: evento.id,
        descripcion: descripcionHistorial(req.user.nombre, evento),
        datos_anteriores: evento.antes == null ? null : JSON.stringify(evento.antes),
        datos_nuevos: evento.despues == null ? null : JSON.stringify(evento.despues),
        direccion_ip: req.ip || null,
    }, connection);
}
