# AWS S3: configuración y verificación

## Estado y alcance

Bucket: `gestos-documentos-2026`. Región: `us-east-1`. Cifrado: SSE-S3. Versionado: habilitado. Acceso público bloqueado.

El código integra subida real desde el frontend, carpetas físicas mediante prefijos, edición, movimiento, descarga, versiones y papelera lógica. No se han subido archivos de prueba a AWS. La credencial local `default` respondió `InvalidClientTokenId`: iniciar sesión en Firefox no autentica Node. Falta configurar el perfil dedicado y ejecutar las pruebas reales desde la interfaz.

## 1. IAM desde la sesión de Firefox

1. Abre IAM → Políticas → Crear política → JSON.
2. Pega el contenido de `backend/config/iam-s3-policy.json`.
3. Nombra la política `GestosDocumentosS3` y créala.
4. Para desarrollo local con claves: IAM → Usuarios → Crear usuario → nombre `gestos-documentos-local`. No requiere acceso a la consola.
5. Asigna directamente la política `GestosDocumentosS3`; no añadas AdministratorAccess ni AmazonS3FullAccess.
6. En ese usuario: Credenciales de seguridad → Claves de acceso → Crear clave. Selecciona el caso de CLI/aplicación local correspondiente.
7. Guarda la clave secreta únicamente en tu equipo. No la pegues en chats, código, frontend ni capturas. Si ya usas IAM Identity Center, es preferible asignar estos mismos permisos mediante un permission set y usar `aws configure sso --profile gestos-documentos` en lugar de crear claves duraderas.
8. La primera declaración permite operar versiones de objetos; `CopyObject` utiliza lectura del origen y escritura del destino. La segunda permite inspección/listado para verificaciones manuales. El acceso queda limitado a este bucket, pero abarca sus prefijos porque los usuarios crearán carpetas de nombre variable en la raíz.

No se necesitan permisos KMS con SSE-S3. No cambiar las cuatro opciones de bloqueo público. En S3 → Permisos → Propiedad de objetos, confirmar `Bucket owner enforced / ACL deshabilitadas`.

Referencias: https://docs.aws.amazon.com/IAM/latest/UserGuide/access-key-self-managed.html ; https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sso.html ; https://docs.aws.amazon.com/AmazonS3/latest/API/API_DeleteObject.html

## 2. Autenticación local

AWS CLI ya está instalado. En PowerShell ejecuta:

```powershell
aws configure --profile gestos-documentos
```

Introduce las claves localmente, región `us-east-1` y formato `json`. El backend está preparado para `AWS_PROFILE=gestos-documentos`, sin claves en su `.env`.

Comprueba solo lectura:

```powershell
aws sts get-caller-identity --profile gestos-documentos
aws s3api get-bucket-versioning --bucket gestos-documentos-2026 --profile gestos-documentos
aws s3api get-bucket-ownership-controls --bucket gestos-documentos-2026 --profile gestos-documentos
```

Si usas SSO, ejecuta `aws sso login --profile gestos-documentos` antes de arrancar Node y vuelve a hacerlo cuando caduque la sesión. No combines un perfil válido con variables AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY antiguas, pues pueden tomar prioridad.

## 3. Cambios ya realizados

1. Entorno local del backend: bucket y región indicados, `UPLOAD_MAX_BYTES=20971520`, CORS para `http://127.0.0.1:5173` y `http://localhost:5173`. Comentarios `//code mode S3` en código y `# code mode S3` en `.env`.
2. MySQL comprobado con consultas reales: existen carpetas, documentos, versiones, configuración y tipos permitidos.
3. Migración aditiva: `carpetas.ruta_s3`, `carpetas.s3_version_id` y `archivos_versiones.s3_version_id`, todas nullable para preservar registros anteriores. El script reutilizable es `backend/scripts/configurar-s3.js`.
4. Política global actualizada: 30 GiB (`32212254720` bytes), 20 MiB por archivo (`20971520`), 10 por lote, 30 días de papelera previstos, descargas y reemplazos habilitados. Se respaldó la fila previa en `backend/backups/` y se registró el cambio en historial como preparación técnica autorizada, sin atribuirlo a un usuario humano.
5. Se verificaron los tipos activos existentes: PDF, DOCX, XLSX, PNG, JPEG (jpg/jpeg). No se recrearon ni duplicaron catálogos.
6. Subida: un multipart por lote con títulos individuales; MySQL confirma todas las filas o ninguna. Si falla una operación antes de COMMIT se limpian versiones S3 conocidas. Ante resultado incierto se preservan objetos para revisión; nunca se borran a ciegas.
7. Las descargas usan el título actual con la extensión de la versión solicitada y un enlace firmado de cinco minutos.
8. La cuota proviene de los tamaños de todas las versiones registradas en MySQL, incluida papelera. No es la factura ni el tamaño físico total que reporta AWS. Versiones externas/huérfanas pueden producir diferencias.

El script de preparación no debe ejecutarse rutinariamente: aunque es idempotente, reaplica los valores acordados y podría reemplazar políticas modificadas después por el administrador. En otro entorno ejecútalo una vez tras importar el SQL.

## 4. Carpetas y organización física

Crear `Proyecciones` genera el marcador vacío `Proyecciones/`. Un archivo se guarda bajo `Proyecciones/ID_ARCHIVO/ID_VERSION.pdf`. Subcarpetas mantienen sus nombres en el prefijo. Los documentos sin carpeta usan `documentos/`, nombre reservado.

Crear carpeta depende ahora de S3: si falla el almacenamiento, no se confirma la carpeta en MySQL. Renombrar/mover una carpeta copia sus objetos y versiones a nuevos prefijos; el cambio SQL se confirma antes de intentar limpiar versiones físicas anteriores conocidas. Los movimientos pueden tardar según el contenido. No existe una transacción distribuida entre AWS y MySQL.

Las carpetas antiguas no se han migrado automáticamente en AWS. Sus documentos conservan las claves existentes; una carpeta nueva o renombrada se sincroniza. Los objetos antiguos sin VersionId registrado requieren reconciliación antes de eliminar físicamente las copias originales. Enviar a papelera conserva objetos y marcadores visibles en AWS; es una papelera de la aplicación.

La presencia de una fila SQL anterior no garantiza que su objeto exista en este bucket. Si los datos importados contienen rutas de ejemplo, se deben revisar; no se fabricaron objetos ni se borraron registros para aparentar sincronización.

## 5. Arranque y pruebas reales

Reinicia el backend después de configurar el perfil y mantiene MySQL encendido. Inicia frontend y backend con sus comandos habituales `npm run dev`. Accede a `http://127.0.0.1:5173`.

La matriz manual está en `frontend/docs/S3_PRUEBAS_MANUALES.md`. Realizarla con documentos de prueba identificables y usuarios de prueba controlados, sin modificar documentos reales ajenos a la prueba.

## 6. Despliegue posterior en EC2/Ubuntu/PM2

Crear un rol IAM para EC2, asignarle la política y asociarlo a la instancia. En ese entorno retirar `AWS_PROFILE` y las variables de claves: el SDK obtiene credenciales temporales del rol. Configurar bucket/región, conexión MySQL y origen HTTPS real. Reiniciar PM2 con el entorno actualizado. No copiar las credenciales de tu PC a EC2.

El proxy HTTPS deberá admitir el tamaño de lote (hasta 200 MiB de contenido más overhead multipart) y tiempos suficientes. La API limita cada archivo a 20 MiB y cada lote a 10. El proceso lee cada archivo en memoria para enviarlo; revisar límites de memoria/concurrencia antes de producción.

## Pendiente antes de producción

- Limpieza programada que aplique los 30 días de papelera; hoy solo se guarda la política.
- Reconciliación entre claves/versiones de S3 y filas MySQL, incluidos objetos con respuesta de carga perdida.
- Cola persistente de limpieza/reintentos para fallos posteriores al COMMIT.
- Estrategia de respaldo y recuperación coordinada de BD y S3; ensayo de restauración.
- Métricas, alertas de costes y supervisión del almacenamiento físico.
- Idempotencia persistente de cargas para poder reintentar automáticamente una respuesta perdida sin duplicar documentos. Hoy se advierte al usuario que revise Documentos antes de repetir.

No se habilitaron reglas Lifecycle de expiración general ni borrado definitivo desde la interfaz.
