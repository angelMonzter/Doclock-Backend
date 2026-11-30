# Habilitación de prueba de 3 GB

- Se cambió únicamente UPLOAD_MAX_BYTES de 20971520 a 3000000000 en .env y .env.example; credenciales intactas.
- Se ejecutó preparar-evolucion.js: columna nullable maximo_archivo_bytes y tablas cargas_reanudables/estadisticas_cargas. Estadísticas iniciales reconstruidas desde versiones existentes.
- Se ejecutó habilitar-carga-3gb.js: límite global de 3000000000; cuota conservada de 32212254720 bytes. Respaldo de configuración y límites en backend/backups/limites-3gb-1795791119143.json.
- Verificación en lectura: Gestor, administrador y editor heredan 3000000000. No se modificaron permisos ni límites propios de roles. Los roles sin permiso de subida continúan sin poder subir.
- Fragmentos conservados: 104857600 bytes (100 MiB); 3 GB decimales requieren 29 partes. 3 GiB (3221225472 bytes) supera el límite.
- Directorio temporal verificado al arrancar desde backend: backend/var/cargas; aproximadamente 66 GB libres durante la revisión. Partes y ensamblado requieren alrededor de 6 GB temporales para un archivo de 3 GB.
- Validación: 70 pruebas API y 89 frontend; prueba de metadatos 3 GB, límite excedido y restricción de rol 100 MB. No se transfirió un archivo de 3 GB ni se modificó AWS/proxy.

## Prueba manual

Reiniciar la API para cargar .env y actualizar el frontend. Usar un rol con permiso de subida y límite heredado o 3 GB. Seleccionar un archivo real de tipo permitido de hasta 3000000000 bytes. Comprobar progreso y finalización; interrumpir temporalmente la red y verificar reanudación. Si se cierra el navegador, volver a seleccionar el mismo archivo en cargas pendientes. El proxy debe aceptar peticiones de 100 MiB y tiempos suficientes para finalización; el fraccionamiento conserva progreso pero no garantiza conectividad continua.

## Revertir el límite de prueba

Restaurar tamano_maximo_bytes del respaldo y UPLOAD_MAX_BYTES=20971520, después reiniciar API. Conservar las tablas y columna aditivas: eliminarlas perdería sesiones y estadísticas. El respaldo no es una copia completa de documentos o de la base.
