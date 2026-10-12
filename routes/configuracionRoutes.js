import { Router } from 'express';
import * as controller from '../controllers/configuracionController.js';
import auth from '../middleware/auth.js';
import permisos from '../middleware/permisos.js';

const router = Router();

router.use(auth);
router.get('/archivos/uso', controller.usoArchivos);
router.get('/:tipo', controller.obtener);
router.put('/:tipo', permisos('puede_gestionar_configuracion'), controller.actualizar);
router.patch('/:tipo', permisos('puede_gestionar_configuracion'), controller.actualizar);

export default router;
