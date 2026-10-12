import db from '../config/db.js';

const identifier = (value) => {
    if (typeof value !== 'string' || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value)) {
        throw new Error('Identificador SQL no permitido');
    }
    return db.escapeId(value);
};

// SQL, columnas, JOIN y orden se definen en código, nunca desde req.body.
export const query = (sql, values = [], connection = db) => new Promise((resolve, reject) => {
    connection.query(sql, values, (error, result) => error ? reject(error) : resolve(result));
});

export const find = (table, options = {}, connection = db) => {
    const { columns = '*', joins = [], where = {}, orderBy, limit, offset = 0 } = options;
    let sql = 'SELECT ' + columns + ' FROM ' + identifier(table);
    const values = [];

    for (const join of joins) {
        const type = (join.type || 'LEFT').toUpperCase();
        if (!['LEFT', 'INNER', 'RIGHT'].includes(type)) throw new Error('JOIN no permitido');
        sql += ' ' + type + ' JOIN ' + identifier(join.table) + ' ON ' + join.on;
    }

    const conditions = Object.entries(where).map(([field, value]) => {
        if (value === null) return identifier(field) + ' IS NULL';
        values.push(value);
        return identifier(field) + ' = ?';
    });
    if (conditions.length) sql += ' WHERE ' + conditions.join(' AND ');
    if (orderBy) sql += ' ORDER BY ' + orderBy;

    if (limit !== undefined) {
        if (!Number.isInteger(limit) || limit < 1 || !Number.isInteger(offset) || offset < 0) {
            throw new Error('Paginación no válida');
        }
        sql += ' LIMIT ? OFFSET ?';
        values.push(limit, offset);
    }
    return query(sql, values, connection);
};

export const findOne = async (table, field, value, connection = db) => {
    const rows = await find(table, { where: { [field]: value }, limit: 1 }, connection);
    return rows[0];
};

export const insert = (table, data, connection = db) => {
    const fields = Object.keys(data);
    if (!fields.length) throw new Error('No hay datos para insertar');
    return query(
        'INSERT INTO ' + identifier(table) + ' (' + fields.map(identifier).join(', ') + ') VALUES (' + fields.map(() => '?').join(', ') + ')',
        Object.values(data),
        connection,
    );
};

export const update = (table, data, field, value, connection = db) => {
    const fields = Object.keys(data);
    if (!fields.length) throw new Error('No hay datos para actualizar');
    return query(
        'UPDATE ' + identifier(table) + ' SET ' + fields.map((key) => identifier(key) + ' = ?').join(', ') + ' WHERE ' + identifier(field) + ' = ?',
        [...Object.values(data), value],
        connection,
    );
};

export const remove = (table, field, value, connection = db) => {
    return query('DELETE FROM ' + identifier(table) + ' WHERE ' + identifier(field) + ' = ?', [value], connection);
};

export const transaction = async (callback) => {
    const connection = await new Promise((resolve, reject) => {
        db.getConnection((error, result) => error ? reject(error) : resolve(result));
    });
    let commitStarted = false;
    try {
        await connection.promise().beginTransaction();
        const result = await callback(connection);
        commitStarted = true;
        await connection.promise().commit();
        return result;
    } catch (error) {
        if (commitStarted) error.commitUncertain = true;
        try {
            await connection.promise().rollback();
        } catch {
            connection.destroy();
        }
        throw error;
    } finally {
        connection.release();
    }
};
