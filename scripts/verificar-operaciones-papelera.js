import db from '../config/db.js';
import { plan } from '../controllers/papeleraOperacionesController.js';
try {
    const [jobs] = await db
        .promise()
        .query(
            'SELECT estado, COUNT(*) AS total FROM papelera_operaciones GROUP BY estado',
        );
    const [items] = await db
        .promise()
        .query('SELECT COUNT(*) AS total FROM papelera_operacion_items');
    const snapshot = await plan(db);
    console.log(
        JSON.stringify({
            operations: jobs,
            operationItems: items[0].total,
            trashItems: snapshot.items.length,
            readOnlyValidation: true,
        }),
    );
} finally {
    await db.promise().end();
}
