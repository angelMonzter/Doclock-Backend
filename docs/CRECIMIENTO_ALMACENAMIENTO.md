# Crecimiento automático de almacenamiento

## Activación

Aplicar una sola vez `backend/schema/crecimiento_almacenamiento.sql` a la BD del sistema, con respaldo y cargas detenidas. Aplicada el 2026-11-30 por solicitud explícita del usuario mediante `backend/scripts/activar-crecimiento-almacenamiento.js --apply`. Se verificaron 0 cargas pendientes, 117768607 bytes utilizados, cuota inicial de 50000000000 bytes y niveles [50000000000,100000000000,150000000000]. Respaldo: `backend/backups/crecimiento-almacenamiento-1796064847743.json` y su archivo `.before.json`. Se conservaron 3000000000 bytes por archivo y 10 archivos por carga. Las pruebas automatizadas usan BD y S3 simulados.

La migración agrega dos columnas JSON a configuracion_archivos: crecimiento_niveles y ultima_ampliacion. Activa [50000000000,100000000000,150000000000] bytes y establece inicialmente 50 GB. Si ya hay más capacidad o uso, elige el nivel superior correspondiente sin reducirla. Si uso/capacidad superan 150 GB, no activa automáticamente: revisar el SELECT final. Con columnas ausentes o niveles nulos el código conserva la política anterior.

Desplegar backend y frontend junto con esta migración. No cambia límite por archivo, roles, transporte, proveedor S3 ni archivos existentes. La cuota no contrata capacidad externa.

## Funcionamiento

GB decimales. A 45 GB de ocupación pasa de 50 a 100; a 90 GB pasa de 100 a 150. A 135 GB avisa de saturación sin ampliar. A 150 GB rechaza nuevas cargas que no quepan. Se cuenta el tamaño de todas las versiones y papelera, más reservas vigentes sin resultado y la carga entrante. Una carga fragmentada puede disparar la ampliación al reservar espacio, antes de terminar la transferencia. Cancelar/expirar reservas libera su ocupación, pero no reduce niveles ya alcanzados.

La comprobación es parte de las transacciones de carga normal, lotes, versiones y creación de sesiones fragmentadas. Bloqueo global primero, lecturas actuales de uso y reservas, exclusión de la reserva propia al finalizar y actualización/historial en la misma transacción. Si la carga normal falla, la ampliación también se revierte. Los reintentos consultan capacidad persistida y no repiten la ampliación. No se modifica capacidad desde un GET ni depende de que el dashboard esté abierto.

El dashboard muestra preaviso al 85 %, confirmación persistida después de ampliar y alerta al 90 % del último nivel. Actualiza con la consulta documental existente (tras operaciones, navegación o recuperar foco). Incluye texto de reservas cuando corresponde. Al eliminar archivos no reduce la capacidad.

## Agregar niveles manualmente

1. Agregar el valor en bytes decimales, ordenado, a NIVELES_ALMACENAMIENTO en backend/helpers/crecimientoAlmacenamiento.js y desplegar el backend.
2. Agregar el mismo valor a crecimiento_niveles de la fila global mediante una migración SQL manual. Por ejemplo, para autorizar 200 GB:

```sql
UPDATE configuracion_archivos
SET crecimiento_niveles = JSON_ARRAY(50000000000,100000000000,150000000000,200000000000)
WHERE ambito = 'global';
```

No cambiar la cuota actual: la siguiente carga/reserva evaluará el umbral. Un nivel añadido solamente en BD o solamente en código no queda habilitado. No hay editor de niveles en la interfaz. La API impide alterar la cuota automática mediante el formulario; los demás ajustes siguen siendo editables.

## Verificación

Pruebas de umbrales exactos, saltos múltiples, tope, no reducción, reservas, exclusión propia, persistencia, idempotencia, carga HTTP y rechazo de edición de cuota; UI de preaviso, confirmación, saturación y ausencia de política. La concurrencia y transacciones se verifican con dobles de BD: no sustituyen una prueba de integración sobre MySQL antes del despliegue.

Validación realizada: 77 pruebas backend y 94 frontend aprobadas; compilación de producción correcta. Revisión de preaviso, confirmación y saturación a 320/768/1024/1440 px, sin desbordamientos ni errores de página y con navegación por teclado. Capturas: frontend/docs/screenshots/storage-*.png. Prueba reproducible: frontend/scripts/storage-ui-check.cjs (API interceptada, sin conexión a BD).
