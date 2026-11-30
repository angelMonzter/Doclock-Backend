-- Ejecutar una sola vez, con las cargas detenidas y respaldo previo.
-- GB decimales. No cambia límites por archivo ni permisos.
ALTER TABLE configuracion_archivos
    ADD COLUMN crecimiento_niveles JSON NULL,
    ADD COLUMN ultima_ampliacion JSON NULL;

START TRANSACTION;
SELECT id_configuracion FROM configuracion_archivos WHERE ambito = 'global' FOR UPDATE;
SET @uso_actual = (SELECT COALESCE(SUM(tamano_bytes), 0) FROM archivos_versiones);
-- Conserva la capacidad si ya es uno de los niveles; nunca reduce la capacidad existente.
-- Si ya supera 150 GB o el uso supera 150 GB, no activa: revisar manualmente.
UPDATE configuracion_archivos
SET almacenamiento_maximo_bytes = GREATEST(
        CASE WHEN almacenamiento_maximo_bytes > 100000000000 THEN 150000000000
             WHEN almacenamiento_maximo_bytes > 50000000000 THEN 100000000000
             ELSE 50000000000 END,
        CASE WHEN @uso_actual >= 90000000000 THEN 150000000000
             WHEN @uso_actual >= 45000000000 THEN 100000000000
             ELSE 50000000000 END),
    crecimiento_niveles = JSON_ARRAY(50000000000, 100000000000, 150000000000)
WHERE ambito = 'global'
  AND @uso_actual <= 150000000000
  AND (almacenamiento_maximo_bytes IS NULL OR almacenamiento_maximo_bytes <= 150000000000);
COMMIT;
SELECT almacenamiento_maximo_bytes, crecimiento_niveles FROM configuracion_archivos WHERE ambito = 'global';
