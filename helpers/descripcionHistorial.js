const entidades = {
    archivos: 'el archivo',
    carpetas: 'la carpeta',
    categorias: 'la categoría',
    usuarios: 'el usuario',
    roles: 'el rol',
    tipos_archivo_permitidos: 'el tipo de archivo',
    mensajes_sistema: 'el mensaje',
    configuracion_archivos: 'la configuración de archivos',
    configuracion_apariencia: 'la apariencia del sistema',
};

export function descripcionHistorial(usuario, evento) {
    const actor = usuario || 'El sistema';
    const nombre =
        evento.nombre ||
        evento.despues?.titulo ||
        evento.antes?.titulo ||
        evento.despues?.nombre ||
        evento.antes?.nombre;
    const objeto =
        (entidades[evento.entidad] || 'el registro') +
        (nombre ? ` «${nombre}»` : '');
    const acciones = {
        crear: `creó ${objeto}`,
        proteger: `protegió ${objeto} contra eliminación`,
        desproteger: `retiró la protección de ${objeto}`,
        subir: `subió ${objeto}`,
        actualizar: `actualizó ${objeto}`,
        eliminar: `envió ${objeto} a la papelera`,
        restaurar: `restauró ${objeto} de la papelera`,
        reemplazar: `subió una nueva versión de ${objeto}`,
        restaurar_version: `restauró una versión anterior de ${objeto}`,
        solicitar_descarga: `solicitó descargar ${objeto}`,
        eliminar_definitivamente: `eliminó ${objeto} de la papelera; ya no se puede restaurar`,
        liberar_espacio: `completó la eliminación de ${objeto} del almacenamiento`,
        iniciar_sesion: 'inició sesión',
    };
    let detalle = acciones[evento.accion];
    if (
        evento.accion === 'actualizar' &&
        evento.despues?.activo !== undefined &&
        evento.antes?.activo !== evento.despues.activo
    ) {
        detalle = `${evento.despues.activo ? 'activó' : 'desactivó'} ${objeto}`;
    } else if (
        evento.accion === 'actualizar' &&
        evento.antes?.titulo &&
        evento.despues?.titulo &&
        evento.antes.titulo !== evento.despues.titulo
    ) {
        detalle = `cambió el nombre del archivo «${evento.antes.titulo}» a «${evento.despues.titulo}»`;
    } else if (
        evento.accion === 'actualizar' &&
        evento.despues?.sid_carpeta !== undefined &&
        evento.antes?.sid_carpeta !== evento.despues.sid_carpeta
    ) {
        detalle = `movió ${objeto} a otra carpeta`;
    }
    return `${actor} ${detalle || 'realizó un cambio en ' + objeto}.`.slice(
        0,
        500,
    );
}
