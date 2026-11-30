import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import auth from '../middleware/auth.js';
import * as controller from '../controllers/cargasController.js';

const router = Router();
router.use(auth);
router.get('/', controller.pendientes);
router.post('/', rateLimit({ windowMs: 900000, limit: 60 }), controller.iniciar);
router.get('/:id', controller.estado);
router.put('/:id/partes/:file/:part', controller.recibirParte);
router.post('/:id/finalizar', controller.finalizar);
router.delete('/:id', controller.cancelar);
export default router;
