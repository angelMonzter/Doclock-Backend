# Dashboard, permisos y cargas reanudables

**Ajuste del 26 de noviembre:** las referencias históricas a seis permisos de eliminación por tabla quedan sustituidas por un único permiso, `puede_eliminar_archivos`, mostrado como «Eliminar registros». Se conserva su valor existente y los requisitos de gestión del módulo. No se necesita migración para esta unificación; `puede_vaciar_papelera` sigue separado. La preparación de evolución ya no añade los seis campos por tabla.

Implementado el 25 de noviembre de 2026. Código y pruebas preparados; **la migración y la configuración de infraestructura no se ejecutaron**. No se usaron datos reales ni se cargaron objetos de prueba en AWS.

Compatibilidad corregida tras reportarse `ER_BAD_FIELD_ERROR`: la sesión no depende de las columnas nuevas. En el esquema anterior, los nuevos permisos quedan denegados y las cargas habituales conservan las versiones aunque aún no exista la tabla estadística. Las funciones nuevas siguen requiriendo esta migración; no se simula su disponibilidad.

## Activación sobre el esquema vigente

1. Respaldar la BD y verificar que está instalado el esquema v2 (`frontend/bd_v2.sql`) y las migraciones previas de S3/papelera. `db.sql` es el esquema antiguo y no sustituye la migración de una instalación existente.
2. Con la API detenida, ejecutar desde `backend`: `node scripts/preparar-evolucion.js`. Es aditiva e idempotente: agrega seis permisos denegados por defecto, `roles.maximo_archivo_bytes` nullable, sesiones de carga y estadísticas. No modifica cuotas, archivos ni objetos S3. Reconstruye las estadísticas únicamente a partir de versiones que todavía existen, usando su fecha de creación y la categoría actual al migrar.
3. Configurar `UPLOAD_MAX_BYTES=3000000000` para permitir hasta 3 GB, y un `UPLOAD_STAGING_DIR` absoluto en un disco persistente con acceso exclusivo a la aplicación. Si no se define, usa `var/cargas` relativo al directorio de arranque. No se debe publicar ese directorio por HTTP. Para varias instancias se requiere almacenamiento compartido; no usar discos efímeros independientes.
4. En Ajustes de archivos, establecer un máximo global compatible y capacidad suficiente. Desde un administrador distinto, asignar 1, 2 o 3 GB al rol y sus permisos de eliminación. Un rol heredado conserva el máximo global/servidor; no se amplía automáticamente. Si solo existe un administrador, preparar otro mediante el flujo existente antes de editar el rol de la sesión.
5. Revisar proxy/servidor: cada petición de parte admite 104857600 bytes (100 MiB), con margen para cabeceras; ajustar límites y tiempos de espera a la conexión esperada. La confirmación incluye envío a S3 y puede tardar. `UPLOAD_REQUEST_TIMEOUT_MS` controla el tiempo de recepción de Node: 900000 ms por defecto (15 minutos), configurable de 60000 a 86400000 ms. El proxy debe permitir también la confirmación completa.
6. Actualizar IAM con `s3:AbortMultipartUpload` (política local actualizada) y configurar en S3 una regla `AbortIncompleteMultipartUpload` para retirar multipart huérfanos. Esto se prepara como requisito de despliegue, no se aplicó a AWS.
7. Ejecutar periódicamente `node scripts/limpiar-cargas.js` desde el mismo entorno/directorio de la API. Retira partes de cargas confirmadas o caducadas y conserva los recibos de confirmación hasta siete días. Supervisar espacio libre; durante ensamblado se necesita espacio adicional equivalente al lote completo.
8. Desplegar frontend y backend juntos; verificar una carga real controlada, pérdida de conexión y reanudación, y luego un archivo del tamaño máximo permitido antes de habilitarlo para todos.

## Algoritmo y garantías

Se conserva el transporte existente para lotes cuyos archivos no superan 100 MiB. Si alguno supera ese tamaño, todo el lote usa la ruta reanudable para conservar su atomicidad. Las nuevas versiones grandes usan el mismo protocolo.

1. El navegador calcula SHA-256 de cada bloque de 100 MiB, manteniendo en memoria solo el bloque actual. El último puede ser menor. Guarda localmente únicamente el identificador de sesión; no almacena el contenido del archivo ni credenciales nuevas.
2. `POST /api/cargas` registra UUID, propietario, metadatos, tamaños y hashes. Las sesiones duran siete días desde su creación; máximo tres pendientes por usuario, hasta veinte archivos por lote y 3 GB por archivo, sujetos además a límites globales/rol/servidor.
3. `PUT /api/cargas/:id/partes/:archivo/:parte` recibe una parte por streaming a disco, verifica tamaño y checksum y la confirma con nombre determinista. La parte incompleta no se marca como recibida. Repetir una parte válida es seguro.
4. `GET /api/cargas/:id` devuelve las partes recibidas. Tras un corte se reenvían solo las pendientes; el navegador reintenta errores de red/5xx hasta cinco intentos por operación, con espera creciente. Sin conexión espera y permite pausar. No reintenta prohibiciones de permisos.
5. `POST /api/cargas/:id/finalizar` ensambla por streaming y reutiliza las validaciones existentes de tipo real, extensión, categoría, carpeta, permisos y capacidad. S3 recibe archivos grandes mediante multipart de 16 MiB, evitando reservar varios GB de RAM en Node.
6. Documentos, versiones, historial, estadísticas y recibo de sesión se confirman en la misma transacción. Un reintento de finalización devuelve los mismos IDs. Se conserva la compensación S3 existente y su precaución ante COMMIT incierto.
7. `GET /api/cargas` lista pendientes del usuario. La pantalla permite recuperar los metadatos y volver a seleccionar los archivos; se exige que sus hashes coincidan. `DELETE /api/cargas/:id` caduca una sesión pendiente, sin eliminar documentos ya confirmados.

La red se interrumpe durante un corte: lo que se conserva es el trabajo confirmado. Cerrar la página requiere seleccionar otra vez los archivos locales. No hay subida en segundo plano con el navegador cerrado. Pausar durante la confirmación no garantiza cancelación del guardado; al reanudar se consulta el recibo. El descarte explícito del servidor se distingue de pausar el envío.

La reanudación duradera es navegador → API/disco. El envío final API → S3 reintenta partes mediante el SDK; si el proceso cae durante esa fase, la finalización se vuelve a iniciar desde los temporales y la regla de ciclo de vida retira multipart huérfanos. La transacción documental conserva el bloqueo global existente mientras termina S3: la finalización de lotes grandes puede retrasar otras escrituras. No se afirma recuperación exacta de operaciones remotas con respuesta desconocida; revisar los avisos de reconciliación existentes.

Referencia del protocolo S3: [Multipart upload overview](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html).

## Estadísticas

`GET /api/archivos/estadisticas?from=YYYY-MM-DD&to=YYYY-MM-DD`, con permiso de lectura. Rangos inclusivos en UTC de 1–366 días, comparación con el período anterior de la misma duración, conteo y bytes de archivos/versiones, serie diaria completada con ceros y distribución por categoría. Cada versión confirmada escribe un evento sin datos personales en `estadisticas_cargas`. La purga documental no borra estos agregables. La migración no puede recuperar cargas ya purgadas ni categorías históricas anteriores a la migración.

## Eliminación

`puede_eliminar_usuarios`, `puede_eliminar_roles`, `puede_eliminar_categorias`, `puede_eliminar_carpetas`, `puede_eliminar_tipos_archivo` y `puede_eliminar_mensajes`. Además se requiere el permiso de gestión correspondiente. Usuarios y catálogos se desactivan; carpetas y archivos pasan a papelera. `puede_eliminar_archivos` y `puede_vaciar_papelera` conservan su semántica. Reactivar sigue requiriendo gestión; restaurar archivos sigue usando el permiso existente.

Se controla también `PATCH/PUT activo:0` para evitar eludir DELETE. Se conserva la protección de cuenta/rol propios, se bloquean roles con usuarios activos y se registra el historial. Tipos de archivo y Mensajes continúan usando exclusivamente su transporte dummy en la interfaz: sus acciones no afectan la API real ni la política documental.

## Verificación

Pruebas de API con MySQL/S3 simulados; pruebas de checksums, propietario, pérdida/reintento de confirmación, límites, fechas e invalidación. Revisión visual con Edge y todas las rutas API interceptadas a 320/768/1024/1440 px. No sustituye la prueba de despliegue con proxy, volumen persistente y S3 reales ni una prueba de carga de 3 GB.
