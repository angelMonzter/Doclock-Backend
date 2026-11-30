# API del sistema documental

## Integración S3 actual

La configuración, política IAM, migración aditiva, límites acordados y pendientes
de producción se detallan en [docs/S3_IMPLEMENTACION.md](docs/S3_IMPLEMENTACION.md).
Esta guía prevalece sobre las referencias históricas siguientes a operaciones
simuladas o a carpetas exclusivamente lógicas. El frontend ya envía cargas reales.
Las pruebas reales requieren configurar el perfil local `gestos-documentos`.

El lote admite `titulos` como arreglo JSON con un título por archivo, además del
campo `titulo` compartido anterior. Las carpetas nuevas crean prefijos por nombre
en S3; los documentos de raíz utilizan `documentos/`. Se conserva el VersionId de
AWS para descarga, copia y limpieza de versiones conocidas.

Backend en Node.js y Express. Usa MySQL mediante mysql2, sin ORM, y conserva
la estructura de controllers, routes, middleware, config y helpers.

## Iniciar

Desde la carpeta backend:

~~~powershell
npm install
npm run dev
~~~

Para ejecutar sin recarga automática: npm start.
URL local: http://localhost:4000/api.
Comprobación de arranque: GET /api/health. Este endpoint no prueba la conexión a MySQL.

Se requiere Node.js 22 o superior. Las dependencias ya están instaladas.
El archivo .env local contiene un JWT_SECRET generado aleatoriamente y está excluido de Git.

## Configuración local

- DB_NAME=sistema_documentos corresponde al CREATE DATABASE de frontend/bd_v2.sql.
- DB_HOST=127.0.0.1, DB_PORT=3306, DB_USER=root y DB_PASSWORD vacío son valores
  iniciales para desarrollo local: ajústalos a tu instalación.
- CORS_ORIGIN admite orígenes separados por comas.
- La conexión utiliza UTF8_BIN y fechas UTC.
- Completa S3_BUCKET, AWS_REGION y las credenciales AWS, o utiliza un rol IAM.
- Para almacenamiento compatible con S3, configura S3_ENDPOINT y, si lo requiere,
  S3_FORCE_PATH_STYLE=true.
- UPLOAD_MAX_BYTES limita el tamaño por archivo desde el servidor. Se aplica el
  menor límite entre este valor y la configuración de la BD.
- La API puede arrancar sin S3. Las operaciones que lo necesitan fallan hasta configurarlo.
- No se ejecutan migraciones, creación de tablas ni consultas al arrancar.
  La BD debe estar importada previamente. Este trabajo no importó ni alteró datos.

Los datos de demostración de bd_v2.sql incluyen mariana@example.com con contraseña
SoloDemo-2026!; solo sirven si importaste esos ejemplos. Cambia esa contraseña
antes de utilizar el sistema con información real.

## Autenticación

POST /api/auth/login

~~~json
{
    "correo": "mariana@example.com",
    "password": "SoloDemo-2026!"
}
~~~

Devuelve token y perfil, sin el hash de contraseña.
Admite bcrypt para contraseñas nuevas y el formato scrypt del SQL de ejemplo.

En las demás rutas envía:

~~~text
Authorization: Bearer TU_TOKEN
~~~

GET /api/auth/me devuelve el usuario y sus permisos vigentes.
Cada petición comprueba que el usuario y su rol estén activos.
No hay registro público: un usuario con puede_gestionar_usuarios crea las cuentas.

## Rutas de catálogos

Estos prefijos tienen GET /, GET /:id, POST /, PUT /:id, PATCH /:id y DELETE /:id.
PUT y PATCH aceptan los campos modificables presentes en el cuerpo.
DELETE desactiva el registro; no lo borra físicamente.

| Prefijo | Permiso de escritura |
| --- | --- |
| /api/usuarios | puede_gestionar_usuarios |
| /api/roles | puede_gestionar_usuarios |
| /api/categorias | puede_gestionar_categorias |
| /api/tipos-archivo | puede_gestionar_configuracion |
| /api/mensajes | puede_gestionar_configuracion |

Las lecturas de usuarios y roles requieren puede_gestionar_usuarios.
Categorías y tipos admiten también permisos de consulta/carga/edición de documentos
según el caso, para alimentar los formularios.
GET /api/mensajes/activos está disponible para cualquier usuario autenticado;
la administración completa de mensajes requiere puede_gestionar_configuracion.

Las listas aceptan limit (1 a 100, predeterminado 50) y offset (desde 0).
Devuelven arreglos; no incluyen un total de paginación.
Las respuestas de error usan { "msg": "Mensaje" }.

Ejemplo de POST /api/usuarios:

~~~json
{
    "nombre": "Luis Pérez",
    "correo": "luis@example.com",
    "password": "MiClave-2026!",
    "sid_rol": "ROLLECTOR1",
    "activo": 1
}
~~~

El backend genera id_usuario; no aceptes IDs principales desde el cliente.
Para reactivar un catálogo o usuario utiliza PATCH /:id con { "activo": 1 }.
No puedes desactivar tu cuenta ni cambiar tu propio rol.
Otro administrador debe editar el rol que estás usando.

Ejemplo de POST /api/categorias:

~~~json
{
    "nombre": "Contratos",
    "descripcion": "Documentación contractual",
    "color": "#194e3e"
}
~~~

Ejemplo de POST /api/tipos-archivo:

~~~json
{
    "tipo_mime": "application/pdf",
    "extensiones": ["pdf"],
    "descripcion": "PDF"
}
~~~

## Carpetas

| Método | Ruta | Operación |
| --- | --- | --- |
| GET | /api/carpetas | Lista activas; papelera=1 lista eliminadas |
| GET | /api/carpetas/:id | Consulta una carpeta |
| POST | /api/carpetas | Crea una carpeta |
| PUT / PATCH | /api/carpetas/:id | Renombra, describe o mueve |
| DELETE | /api/carpetas/:id | Envía una carpeta vacía a papelera |
| POST | /api/carpetas/:id/restaurar | Restaura la carpeta |

Campos: nombre, descripcion y sid_carpeta_padre (null para raíz).
Para filtrar el listado: sid_carpeta_padre=raiz o un identificador.
Las escrituras requieren puede_gestionar_carpetas.
Se rechazan ciclos y padres inexistentes/inactivos.
El borrado no es recursivo: primero mueve el contenido, incluido el de papelera.
Al restaurar, la carpeta padre debe estar activa y el nombre no debe entrar
en conflicto con otra carpeta activa del mismo nivel.

## Documentos y versiones

| Método | Ruta | Operación |
| --- | --- | --- |
| GET | /api/archivos | Activos; papelera=1 para eliminados |
| GET | /api/archivos/:id | Documento con versión vigente |
| POST | /api/archivos | Carga individual |
| POST | /api/archivos/lote | Carga múltiple |
| PUT / PATCH | /api/archivos/:id | Modifica metadatos |
| GET | /api/archivos/:id/versiones | Lista versiones |
| POST | /api/archivos/:id/versiones | Agrega una versión |
| POST | /api/archivos/:id/versiones/:versionId/restaurar | Cambia la versión vigente |
| GET | /api/archivos/:id/descarga | Enlace para la versión vigente |
| GET | /api/archivos/:id/versiones/:versionId/descarga | Enlace para una versión |
| DELETE | /api/archivos/:id | Envía a papelera |
| POST | /api/archivos/:id/restaurar | Restaura desde papelera |

Consulta y descarga requieren puede_ver_archivos; carga, puede_subir_archivos;
metadatos y versiones, puede_editar_archivos; papelera, puede_eliminar_archivos.

Carga individual: multipart/form-data con archivo, titulo, sid_categoria,
descripcion opcional y sid_carpeta opcional (vacío para raíz).
Carga múltiple: usa archivos repetido por cada archivo y los mismos metadatos
compartidos para todos; si necesitas títulos distintos, usa cargas individuales.
El lote respeta archivos_maximos_por_carga, con un tope del servidor de 20.
Si falla un archivo, se revierte todo el lote.

Reemplazo: multipart/form-data con archivo y comentario opcional.
No envíes sid_version_actual ni rutas S3: el servidor los establece.

El listado admite sid_categoria y sid_carpeta (raiz o ID).
Se verifica categoría activa, carpeta activa, tipo real detectado por firma,
extensión permitida, tamaño y cuota total contando todas las versiones y papelera.
El detector admite formatos binarios reconocibles como los PDF, imágenes y
documentos Office sembrados en el SQL. Dar de alta un MIME no incorpora por sí
solo un detector para formatos de texto o formatos desconocidos.

Los temporales se guardan en la carpeta temporal del sistema y se limpian al
finalizar la petición; no se publican mediante una carpeta estática.
S3 conserva los objetos y la BD guarda las claves. Las descargas usan enlaces
firmados de 5 minutos; un enlace ya emitido funciona hasta vencer.
El historial registra la emisión del enlace, no confirma que se haya descargado.

Restaurar una versión conserva las demás y exige que pertenezca al documento.
El reemplazo y la restauración respetan permitir_reemplazar_archivos.
La papelera conserva los objetos físicos; no hay purga automática.
dias_papelera queda disponible como política para una futura tarea de limpieza.

## Configuración e historial

- GET /api/configuracion/apariencia
- PUT / PATCH /api/configuracion/apariencia
- GET /api/configuracion/archivos
- GET /api/configuracion/archivos/uso: resumen autenticado para el repositorio;
  devuelve bytes_utilizados de todas las versiones (incluida papelera),
  almacenamiento_maximo_bytes nullable, tamano_maximo_efectivo_bytes y
  archivos_maximos_efectivos (menor límite entre BD y servidor).
- PUT / PATCH /api/configuracion/archivos
- GET /api/historial
- GET /api/historial/:id

La configuración de apariencia incluye nombre_empresa, tema,
imagen_empresa_s3 y colores. imagen_empresa_s3 es una referencia:
esta ruta no sube imágenes de marca.
La configuración de archivos usa los nombres exactos de las columnas del SQL.
Las escrituras de configuración requieren puede_gestionar_configuracion.
Se crea el registro global al guardar si aún no existe; no se crean tablas.
Configura archivos antes de crear carpetas o subir documentos.

Historial exige puede_ver_historial y admite filtros entidad, sid_entidad y
sid_usuario. No permite crear, modificar ni eliminar eventos desde HTTP.
Los controladores registran las operaciones junto con la mutación en una
transacción. Nunca guardan contraseñas ni tokens en el historial.

## Función global y transacciones

helpers/dbHelpers.js conserva find, findOne, insert, update y remove.
Añade query y transaction. Los valores se parametrizan; los nombres de tablas,
columnas, joins y orden se definen en código, nunca se reciben del cliente.

Dentro de transaction pasa connection a cada helper y al registro del historial.
Las mutaciones de carpetas y cargas bloquean la configuración global de archivos
para serializar cambios del árbol y comprobaciones de cuota.

S3 no forma parte de la transacción MySQL. Si una operación falla antes de confirmar,
se intenta limpiar el objeto cargado. Si la limpieza falla o se pierde la respuesta
de COMMIT, el servidor registra las claves para revisión; no borra a ciegas objetos
que podrían haber quedado confirmados. No existe todavía una tarea automática de
reconciliación de objetos huérfanos.

## Pruebas

~~~powershell
npm test
~~~

Las pruebas levantan HTTP local y simulan MySQL y S3. Cubren autenticación,
permisos, hashes, validaciones, transacciones, carpetas, versiones y cargas.
No conectan tu base de datos ni suben objetos reales.
La importación del SQL y las credenciales reales requieren una prueba de integración
en tu entorno antes de considerar la API validada de extremo a extremo.


## Eliminación de papelera

Antes de desplegar este cambio sobre una BD existente, ejecutar desde backend:

```sh
node scripts/preparar-papelera.js
```

La migración aditiva/idempotente agrega `roles.puede_vaciar_papelera` y `en_purga` en archivos/carpetas. No elimina registros ni concede permisos. En la BD local ya fue aplicada. Un administrador debe conceder el nuevo permiso al rol correspondiente desde Roles; también se requiere `puede_ver_archivos`. Se mantiene la regla de no editar el rol de la propia sesión.

POST `/api/archivos/papelera/vaciar` marca todos los elementos elegibles, no solo la página visible. Confirma el estado y su historial antes de contactar S3. Los elementos en purga ya no aparecen en papelera ni pueden restaurarse, aunque falle la limpieza. Las carpetas con contenido se conservan.

La limpieza procesa hasta 20 elementos por petición y deja el resto pendiente; se continúa con el botón Reintentar limpieza (`{ "solo_pendientes": true }`). Ese reintento no incorpora elementos recién enviados a papelera. No hay limpieza automática en segundo plano en este cambio.

Para archivos, lista todas las versiones/marcadores de las claves exactas registradas y elimina cada VersionId. No borra por prefijos ni vacía el bucket completo. Para carpetas elimina únicamente la versión del marcador registrada, para no afectar carpetas que reutilicen la misma ruta. Los objetos huérfanos de operaciones anteriores en otras rutas siguen perteneciendo a la reconciliación pendiente, no a esta operación.

MySQL conserva referencias y tamaños mientras la eliminación física no termine. Solo entonces se borran archivos_versiones y el registro documental; el historial permanece. Si hay fallo de S3, red o confirmación de MySQL, se puede repetir la limpieza de forma idempotente. La cuota sigue contando todos los bytes pendientes, evitando anunciar espacio liberado antes de confirmarlo.

IAM requiere ListBucketVersions y DeleteObjectVersion además de los permisos existentes. La política del proyecto ya los incluye. Se verificó por lectura que el bucket real tiene versionado Enabled y admite listar versiones; las pruebas de eliminación usan S3 simulado y no borran archivos reales.

Los nuevos eventos guardan frases como «Mariana envió el archivo Cotización a la papelera» con nombre e identificador del actor. Solicitar descarga no equivale a confirmar que la descarga terminó. El visor traduce también los eventos antiguos cuando sus datos permiten identificar el documento.
# Evolución del 25 de noviembre de 2026

Dashboard estadístico, límites por rol, permisos de eliminación y cargas reanudables: consultar [guía de activación y protocolo](docs/EVOLUCION_CARGAS.md). Requiere ejecutar `scripts/preparar-evolucion.js` antes de desplegar este backend sobre una BD existente. La migración no se ejecuta automáticamente al arrancar.

