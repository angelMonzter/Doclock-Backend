-- Ejecutar una sola vez antes de desplegar el código, con respaldo y escrituras detenidas.
-- No elimina documentos ni modifica S3. DDL de MySQL no es transaccional.
ALTER TABLE roles
    ADD COLUMN puede_eliminar_carpetas TINYINT(1) NOT NULL DEFAULT 0,
    ADD COLUMN puede_proteger_carpetas TINYINT(1) NOT NULL DEFAULT 0;

-- Conserva la capacidad de borrado de los roles que ya la tenían.
UPDATE roles SET puede_eliminar_carpetas = 1
WHERE puede_gestionar_carpetas = 1 AND puede_eliminar_archivos = 1;

ALTER TABLE carpetas
    ADD COLUMN protegida TINYINT(1) NOT NULL DEFAULT 0,
    ADD COLUMN lote_eliminacion CHAR(36) NULL,
    ADD COLUMN raiz_eliminacion CHAR(10) NULL,
    ADD INDEX idx_carpetas_lote (lote_eliminacion);
ALTER TABLE archivos
    ADD COLUMN lote_eliminacion CHAR(36) NULL,
    ADD COLUMN raiz_eliminacion CHAR(10) NULL,
    ADD INDEX idx_archivos_lote (lote_eliminacion);

-- Habilitar «Proteger y desproteger carpetas» para el rol administrador elegido
-- desde Roles y permisos, usando otro administrador (se conserva la regla actual).
