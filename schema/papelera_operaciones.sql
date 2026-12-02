CREATE TABLE IF NOT EXISTS papelera_operaciones (
    id CHAR(36) PRIMARY KEY,
    usuario CHAR(10) NOT NULL,
    actor VARCHAR(150) NOT NULL,
    estado VARCHAR(20) NOT NULL DEFAULT 'preparada',
    revision CHAR(64) NOT NULL,
    seleccion JSON NULL,
    creada DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    actualizada DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_papelera_estado (estado)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS papelera_operacion_items (
    operacion CHAR(36) NOT NULL,
    clave VARCHAR(32) NOT NULL,
    estado VARCHAR(20) NOT NULL,
    posicion INT NOT NULL,
    detalle JSON NOT NULL,
    mensaje VARCHAR(255) NULL,
    PRIMARY KEY (operacion, clave),
    INDEX idx_papelera_items (operacion, estado, posicion),
    FOREIGN KEY (operacion) REFERENCES papelera_operaciones(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
