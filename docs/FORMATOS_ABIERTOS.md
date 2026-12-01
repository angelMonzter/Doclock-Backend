# Política de formatos abiertos

La API publica `politica_formatos` en GET /configuracion/archivos/uso. `helpers/tiposCarga.js` concentra exclusiones, normalización de nombres y detección de contenido. El catálogo tipos_archivo_permitidos se conserva para consulta y compatibilidad, pero ya no autoriza cargas.

Se permiten formatos no excluidos, incluidos ZIP, RAR, 7Z, AI, PSD, SVG y XML. Se bloquean extensiones de código, scripts, ejecutables e instaladores. La lista no constituye un antivirus ni puede reconocer cualquier lenguaje dentro de un archivo renombrado. Se rechazan cabeceras reconocidas de ejecutables y algunos scripts; no se confía en el MIME enviado por el navegador. PDF conserva su comprobación de tipo real. Los formatos no reconocidos se almacenan como application/octet-stream.

Los comprimidos no se extraen ni se inspecciona su contenido interior. SVG y XML se sirven como descarga mediante el Content-Disposition attachment existente; no se añadió previsualización ni ejecución. Los nombres sin extensión se guardan con extensión técnica dat, sin cambiar nombre_original. Sigue vigente la restricción de la BD: extensión de 1 a 10 caracteres alfanuméricos.

Las cargas reanudables validan el nombre antes de reservar espacio y todas las cargas, incluidas nuevas versiones, validan el contenido al guardar. Se mantienen tamaño, cuota, permisos, integridad de partes, S3 e historial.

Despliegue: actualizar backend y frontend juntos, compilar frontend y reiniciar la API. No requiere SQL ni ejecutar scripts de migración. Recargar la página y retirar/reseleccionar archivos que permanezcan marcados con un error de la política anterior. No se han subido documentos reales para esta validación.
