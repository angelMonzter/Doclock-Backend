import { Router } from 'express';
import * as controller from '../controllers/categoriasController.js';
import auth from '../middleware/auth.js';
import permisos from '../middleware/permisos.js';

const router = Router();

router.use(auth);
router.get(
    '/',
    permisos('puede_ver_archivos', 'puede_subir_archivos', 'puede_editar_archivos', 'puede_gestionar_categorias'),
    controller.listar,
);
router.get(
    '/:id',
    permisos('puede_ver_archivos', 'puede_subir_archivos', 'puede_editar_archivos', 'puede_gestionar_categorias'),
    controller.obtener,
);
router.post('/', permisos('puede_gestionar_categorias'), controller.crear);
router.put('/:id', permisos('puede_gestionar_categorias'), controller.actualizar);
router.patch('/:id', permisos('puede_gestionar_categorias'), controller.actualizar);
router.delete(
    '/:id',
    permisos('puede_gestionar_categorias'),
    permisos('puede_eliminar_archivos'),
    controller.eliminar,
);

export default router;
