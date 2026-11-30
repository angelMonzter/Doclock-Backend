CREATE TABLE IF NOT EXISTS estadisticas_cargas (
    id_version CHAR(10) NOT NULL PRIMARY KEY,
    sid_categoria CHAR(10) NOT NULL,
    tamano_bytes BIGINT UNSIGNED NOT NULL,
    es_version TINYINT(1) NOT NULL DEFAULT 0,
    fecha DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_estadisticas_fecha (fecha, sid_categoria)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COLLATE=utf8_bin
