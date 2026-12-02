# Papelera: eliminación directa y diagnóstico

## Flujo vigente

La API ejecuta la eliminación al confirmar el resumen, tanto para un archivo individual como para una selección o toda la papelera. La respuesta de confirmación espera al procesamiento y la vista consulta después el resultado. No hay cola automática ni polling del navegador. El endpoint de reintento se conserva por compatibilidad, pero también ejecuta y termina la solicitud; la UI permite volver al listado e intentar más tarde con una nueva confirmación.

Se mantienen las tablas papelera_operaciones y papelera_operacion_items, el resumen previo, permisos, protección, selección de descendientes y orden de archivos antes de carpetas. No se requiere una nueva migración.

## Despliegue

1. Detener y retirar del supervisor el proceso antiguo `documentos-papelera` o `node scripts/worker-papelera.js`. No dejar ejecutándose una copia del worker anterior al despliegue.
2. Reiniciar la API con su entorno AWS correcto y desplegar el frontend actualizado.
3. El script worker-papelera.js ahora solo informa que ya no se utiliza y termina. No debe configurarse con reinicio automático.

No se han aplicado migraciones ni realizado borrados reales como parte de este cambio.

## Ejecución y concurrencia

`ejecutarPapelera` mantiene el bloqueo MySQL de sesión `documentos_papelera_worker` durante toda la solicitud. Si otro ejecutor lo tiene, responde 409 sin iniciar un segundo borrado. Bajo ese bloqueo, las operaciones antiguas que quedaron procesando se cierran conservando resultados confirmados y marcando pendientes como error. Esta recuperación ocurre al recibir una nueva confirmación o reintento, nunca desde un GET.

El procesamiento de S3 dispone de un presupuesto de 45 segundos por solicitud y 15 segundos por llamada. Al agotarse el presupuesto, los elementos restantes se cierran como error para intentar más tarde. Esto limita las llamadas S3; no es un timeout global de MySQL ni del proxy HTTP. El proxy debe permitir responder al servidor con el resultado final. Los lotes grandes pueden terminar parcialmente: volver al listado y seleccionar los restantes.

Cada elemento valida permisos actuales y protección, carga ruta_s3/s3_version_id de la BD, lista versiones de la clave exacta, borra y verifica. Para carpetas solo elimina su marcador registrado; no borra recursivamente prefijos. Una versión almacenada en BD también se solicita al borrar aunque ya no aparezca en S3, para permitir recuperación tras resultados inciertos.

Los registros SQL y el resultado eliminado se confirman juntos, después de verificar S3. Si falla, se revierte la transacción del elemento y se conserva en_purga para impedir restaurar un archivo parcialmente borrado. Los demás elementos elegibles pueden continuar; el resultado final distingue eliminados, errores y omitidos. No existe una transacción distribuida S3/MySQL: si el commit falla después de borrar en AWS, se conserva la referencia o el resultado confirmado según lo que realmente persistió.

Una caída de proceso o de MySQL puede impedir guardar el resultado. La UI no afirma éxito: permite consultar el estado y volver al listado. La siguiente solicitud con bloqueo exclusivo recupera operaciones interrumpidas.

## Diagnóstico en consola

Las líneas comienzan con `[papelera]` y contienen JSON. Se correlacionan mediante operacion y elemento; incluyen usuario, fecha y etapa.

- operacion:inicio: perfil configurado, origen de credenciales (variables explícitas o cadena SDK), región, bucket y presencia de endpoint personalizado. El perfil configurado no certifica la identidad efectiva del SDK.
- bd:consultar-referencias / bd:versiones: elemento y cantidad de referencias.
- s3:listar-versiones / s3:eliminar-version / s3:verificar-eliminacion: inicio, éxito o error; bucket, clave, versión cuando aplica, duración y requestId.
- s3:eliminar-marcador / s3:verificar-marcador: carpeta; un 404 esperado se registra como ausente, no como fallo de eliminación.
- bd:eliminar-versiones / bd:eliminar-registro / bd:registrar-historial: etapa SQL.
- elemento:confirmado: la transacción terminó correctamente.
- elemento:error / operacion:error: código, mensaje original, requestId, estado HTTP, intentos del SDK y commit incierto.
- operacion:finalizada: duración y presupuesto agotado, sin afirmar que todos fueron eliminados.

No se registran claves AWS, tokens, cabeceras, clientes ni cuerpos completos. Los detalles técnicos quedan en el servidor; al usuario se le indica que no se pudo completar y que lo intente más tarde. GET de estado no repite ninguna operación destructiva.

## Validación

Pruebas con S3 y MySQL simulados: primera confirmación completa, una versión, idempotencia, fallos en listado/borrado/verificación, conservación de registros, concurrencia, recuperación de operaciones antiguas y presupuesto agotado. Pruebas frontend: eliminación individual y vaciado, espera y controles deshabilitados, éxito, error final y ausencia de reintento automático. La vista aislada scripts/trash-progress-preview.html usa fixtures; `?error=1` muestra fallo sin acceder a datos reales.
