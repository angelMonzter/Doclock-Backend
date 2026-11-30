export default function errores(error, req, res, next) {
    if (res.headersSent) return next(error);
    let status = error.status || 500;
    let msg = status < 500 ? error.message : 'No se pudo completar la operación';

    if (error.code === 'ER_DUP_ENTRY') {
        status = 409;
        msg = 'Ya existe un registro con esos datos únicos';
    } else if (['ER_BAD_FIELD_ERROR', 'ER_NO_SUCH_TABLE'].includes(error.code)) {
        status = 503;
        msg = 'La estructura de la base de datos necesita actualizarse para esta función. Contacta al administrador.';
    } else if (error.code === 'ER_SIGNAL_EXCEPTION') {
        status = 400;
        msg = 'Los datos no cumplen las validaciones de la base de datos';
    } else if (
        [
            'ER_BAD_NULL_ERROR',
            'ER_DATA_TOO_LONG',
            'ER_TRUNCATED_WRONG_VALUE',
            'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD',
        ].includes(error.code)
    ) {
        status = 400;
        msg = 'Revisa los campos obligatorios, formatos y longitudes';
    } else if (['ECONNREFUSED', 'ETIMEDOUT', 'ER_ACCESS_DENIED_ERROR', 'ER_BAD_DB_ERROR'].includes(error.code)) {
        status = 503;
        msg = 'La base de datos no está disponible';
    } else if (error.type === 'entity.parse.failed') {
        status = 400;
        msg = 'El cuerpo de la petición no es JSON válido';
    } else if (error.name === 'MulterError') {
        status = 400;
        msg = error.code === 'LIMIT_FILE_SIZE' ? 'El archivo supera el límite de carga' : 'Carga de archivos no válida';
    } else if (
        [
            'CredentialsProviderError',
            'ExpiredToken',
            'InvalidAccessKeyId',
            'SignatureDoesNotMatch',
            'AccessDenied',
            'NoSuchBucket',
        ].includes(error.name)
    ) {
        //code mode S3: no exponer datos de credenciales ni respuestas internas de AWS.
        status = 503;
        msg = 'El almacenamiento no está disponible. Revisa las credenciales, el bucket y los permisos del backend.';
    } else if (error.name === 'NoSuchKey') {
        status = 409;
        msg = 'El objeto no existe en S3. Revisa la correspondencia entre el documento y el almacenamiento.';
    }

    if (status >= 500) console.error('Error de API:', error.code || error.name);
    res.status(status).json({ msg });
}
