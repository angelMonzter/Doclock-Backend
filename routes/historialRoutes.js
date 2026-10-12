import { Router } from 'express';
import * as controller from '../controllers/historialController.js';
import auth from '../middleware/auth.js';
import permisos from '../middleware/permisos.js';

const router = Router();

router.use(auth, permisos('puede_ver_historial'));
router.get('/', controller.listar);
router.get('/:id', controller.obtener);

export default router;
