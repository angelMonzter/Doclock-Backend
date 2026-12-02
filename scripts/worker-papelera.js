import db from '../config/db.js';
import { procesarSiguiente } from '../helpers/trashWorker.js';
let stopping = false;
process.once('SIGINT', () => {
    stopping = true;
});
process.once('SIGTERM', () => {
    stopping = true;
});
try {
    while (!stopping) {
        try {
            await procesarSiguiente();
        } catch (error) {
            console.error('Worker de papelera:', error.code || error.name);
            if (error.code === 'ER_NO_SUCH_TABLE') throw error;
        }
        if (!stopping)
            await new Promise((resolve) => setTimeout(resolve, 1000));
    }
} catch {
    process.exitCode = 1;
} finally {
    await db.promise().end();
}
