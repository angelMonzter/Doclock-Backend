import { Router } from 'express';
import * as controller from '../controllers/tiposArchivoController.js';
import auth from '../middleware/auth.js';
import permisos from '../middleware/permisos.js';

const router = Router();

router.use(auth);
router.get(
    '/',
    permisos('puede_subir_archivos', 'puede_editar_archivos', 'puede_gestionar_configuracion'),
    controller.listar,
);
router.get(
    '/:id',
    permisos('puede_subir_archivos', 'puede_editar_archivos', 'puede_gestionar_configuracion'),
    controller.obtener,
);
router.post('/', permisos('puede_gestionar_configuracion'), controller.crear);
router.put('/:id', permisos('puede_gestionar_configuracion'), controller.actualizar);
router.patch('/:id', permisos('puede_gestionar_configuracion'), controller.actualizar);
router.delete(
    '/:id',
    permisos('puede_gestionar_configuracion'),
    permisos('puede_eliminar_archivos'),
    controller.eliminar,
);

export default router;
