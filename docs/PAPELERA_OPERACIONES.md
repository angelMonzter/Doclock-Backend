# Papelera: operaciones persistentes y tabla

## Activación

La migración se aplicó localmente el 2026-12-02 con autorización explícita del usuario. El proceso local quedó activo. Es aditiva: crea papelera_operaciones y papelera_operacion_items; no cambia permisos, no marca papelera para borrar y no elimina datos. Respalda la base y aplica antes de activar el worker:

```sh
cd /ruta/sistema_documentos/backend
node scripts/preparar-operaciones-papelera.js --apply
```

Publica backend y frontend juntos. La interfaz conserva el vaciado anterior cuando faltan las tablas nuevas. Para la limpieza persistente inicia un proceso separado con el mismo usuario, .env y permisos de almacenamiento de la API:

```sh
pm2 start scripts/worker-papelera.js --name documentos-papelera --cwd /ruta/sistema_documentos/backend
pm2 save
```

En desarrollo: `node scripts/worker-papelera.js`. No iniciar varias copias deliberadamente; un bloqueo MySQL de sesión impide procesar simultáneamente incluso si existen. Mantener un supervisor para recuperar fallos del proceso. Si no hay worker activo, las operaciones quedan pendientes sin fingir progreso. Para detener nuevas eliminaciones, detener el worker y esperar a que termine el elemento en curso; cerrar el navegador no cancela.

El rol necesita Ver archivos y Vaciar papelera. El worker revalida usuario y rol en cada elemento. La migración no concede permisos. Requiere las migraciones previas de protección/lotes y papelera.

## Protocolo

- GET /api/papelera: búsqueda q, kind, state, sort, limit 10/25/50/100 y offset. Filtrado y paginación en servidor; nunca se filtra únicamente la página del navegador. Se carga el árbol y metadatos para validar protección heredada; catálogos masivos requieren medir este coste antes de ampliar escala.
- POST /api/papelera/operaciones con seleccion=null incluye toda la papelera; un arreglo de claves archivos:ID o carpetas:ID fija la selección y expande carpetas. Solo prepara un resumen, no marca ni elimina.
- POST /operaciones/:id/confirmar verifica revisión bajo el bloqueo de configuración. Si cambió el alcance, devuelve 409 para consultar un nuevo resumen. Marca elementos elegibles en_purga en la misma transacción y activa la operación. Repetir confirmación no duplica trabajo.
- GET /operaciones/:id consulta resultados paginados y contadores globales. Solo el autor con permisos puede ver esa operación; GET no ejecuta borrados. GET /operaciones/reciente devuelve la última del autor.
- POST /operaciones/:id/reintentar vuelve a poner en cola únicamente errores de esa operación. No añade elementos recién llegados.

## Procesamiento y recuperación

El worker toma un elemento por pasada, archivos antes que carpetas y carpetas interiores antes que superiores. Conserva estados pendiente/eliminando/eliminado/error/omitido en MySQL. Tras un reinicio, recoge también eliminando. Los errores no se reintentan indefinidamente; el usuario decide reintentar fallidos.

Se reutiliza eliminarElementoPapelera en la limpieza anterior y en el worker. Conserva protección, comprobación de hijos y auditoría. El nuevo flujo verifica que no queden versiones de la clave exacta; para marcadores comprueba 404 de la versión exacta mediante HeadObject. Un 403 no significa eliminado. Solo después confirma eliminación de los registros y estado eliminado en una transacción. No existe transacción distribuida MySQL/S3: si S3 termina y falla MySQL, las referencias permanecen para reintentar de manera idempotente. Un commit incierto no sobrescribe un estado eliminado ya confirmado.

Marcadores antiguos sin VersionId siguen como error explícito: no se elimina un prefijo completo ni versiones de otros marcadores que reutilicen el nombre. Requieren revisar su referencia, no escribir ELIMINAR en AWS. Permisos AWS necesarios: los existentes de listar versiones, borrar versiones y consultar objetos/versiones. Retención u Object Lock pueden impedir el borrado y no se evaden.

## Validación y límites

Pruebas con MySQL/S3 simulados: alcance y orden, protecciones, revisión caducada, permisos por autor, confirmación idempotente, recuperación de eliminando, bloqueo entre workers, error AWS, comprobación 404 y versiones restantes. Vista aislada para escritorio/móvil: scripts/trash-progress-preview.html. No se han eliminado datos reales. Después de la autorización se aplicó la migración local y se verificó el listado en lectura: 3 elementos, cero operaciones y cero filas de operaciones antes de iniciar el worker. La activación del servidor de producción sigue los comandos de esta guía.

La consulta de estado usa polling acotado (2 segundos, 30 minutos, sin segundo plano), no SSE. Actualizar estado vuelve a consultar y reinicia la observación. El worker es independiente del navegador. Las operaciones conservan sus filas finalizadas como registro; definir una política de retención antes de purgarlas, sin eliminar operaciones activas.
