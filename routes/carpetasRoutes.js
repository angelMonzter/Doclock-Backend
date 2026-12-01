import { Router } from 'express';
import * as controller from '../controllers/carpetasController.js';
import auth from '../middleware/auth.js';
import permisos from '../middleware/permisos.js';

const router = Router();
const gestionar = permisos('puede_gestionar_carpetas');
const consultar = permisos(
    'puede_ver_archivos',
    'puede_subir_archivos',
    'puede_editar_archivos',
    'puede_gestionar_carpetas',
);

router.use(auth);
router.get('/', consultar, controller.listar);
router.get('/:id', consultar, controller.obtener);
router.post('/', gestionar, controller.crear);
router.patch('/:id', gestionar, controller.actualizar);
router.put('/:id', gestionar, controller.actualizar);
router.get(
    '/:id/eliminacion',
    gestionar,
    permisos('puede_eliminar_carpetas'),
    controller.previsualizarEliminacion,
);
router.patch(
    '/:id/proteccion',
    gestionar,
    permisos('puede_proteger_carpetas'),
    controller.proteger,
);
router.delete(
    '/:id',
    gestionar,
    permisos('puede_eliminar_carpetas'),
    controller.eliminar,
);
router.post('/:id/restaurar', gestionar, controller.restaurar);

export default router;
