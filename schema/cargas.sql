CREATE TABLE IF NOT EXISTS cargas_reanudables (
    id_carga CHAR(36) NOT NULL PRIMARY KEY,
    sid_usuario CHAR(10) NOT NULL,
    metadata JSON NOT NULL,
    resultado JSON NULL,
    fecha_creacion DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expira DATETIME NOT NULL,
    INDEX idx_cargas_usuario (sid_usuario, expira)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COLLATE=utf8_bin
