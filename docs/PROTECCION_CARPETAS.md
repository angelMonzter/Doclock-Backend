# Protección y eliminación de carpetas

## Activación

La migración `schema/proteccion_carpetas.sql` está preparada, no ejecutada. No se conectó la base de datos ni se modificó S3 durante esta implementación.

1. Respaldar la base y detener escrituras.
2. Ejecutar la migración una sola vez, antes de desplegar el backend y frontend. El DDL de MySQL no es transaccional: si falla parcialmente, revisar columnas existentes antes de reintentar.
3. Desplegar ambas aplicaciones y habilitar escrituras.
4. Desde otro administrador, asignar al rol administrador elegido «Proteger y desproteger carpetas». Se mantiene la prohibición de editar el propio rol. No se crea ni se privilegia automáticamente un rol.

Ambos permisos nuevos requieren gestionar carpetas. La migración conserva el borrado para roles que ya tenían gestionar carpetas y eliminar archivos. El permiso de protección empieza deshabilitado para todos los roles.

## Reglas

- Eliminar siempre solicita confirmación, aunque no haya contenido activo. El resumen cuenta archivos y subcarpetas de todos los niveles.
- Una revisión del árbol impide confirmar un resumen desactualizado. Se debe consultar nuevamente ante conflicto.
- El envío a papelera es transaccional y agrupa el contenido activo por lote. Restaurar la raíz recupera ese lote, sin recuperar elementos que ya estaban en papelera. El padre y las categorías deben estar activos.
- La protección se hereda. Impide borrar o mover contenido protegido; tampoco permite renombrar o mover una carpeta que contiene una protección. Lectura y carga conservan sus permisos.
- Vaciar papelera omite elementos protegidos y carpetas con contenido activo. La purga procesa archivos y luego carpetas sin descendientes; los pendientes pueden necesitar reintentos. Se comprueba la protección nuevamente antes de eliminar objetos.
- No se permite cambiar la protección mientras exista contenido marcado para purga en la rama.
- Las operaciones usan el bloqueo compartido de configuración y transacciones para coordinar cambios. Proteger y desbloquear generan historial.

## Arquitectura y validación

`arbolCarpetas.js` concentra las reglas puras del árbol. `proteccionCarpetas.js` adapta la lectura transaccional. `carpetasPapeleraController.js` coordina resumen, protección, eliminación y restauración; conserva las funciones existentes de historial y S3.

Pruebas: `npm test -- --test-reporter=dot` en backend, con base de datos y S3 simulados. Incluyen permisos, protección heredada, revisión caducada, restauración por lote y exclusiones de purga. No sustituyen la validación de la migración en una base de pruebas antes de producción.

## Activación realizada (2026-11-30)

Aplicada por solicitud explícita del usuario mediante `scripts/activar-proteccion-carpetas.js --apply`. Respaldo local de esquema y filas de las tres tablas afectadas en `backups/proteccion-carpetas-1796099220091.json` (excluido de Git). Verificados los permisos: administrador con eliminación y protección; editor y Borrador con eliminación; los demás sin permisos nuevos. No se borraron documentos ni se modificó S3. Esta activación sustituye el estado pendiente descrito arriba.
