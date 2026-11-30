import { Router } from 'express';
import * as controller from '../controllers/usuariosController.js';
import auth from '../middleware/auth.js';
import permisos from '../middleware/permisos.js';

const router = Router();

router.use(auth);
router.get('/', permisos('puede_gestionar_usuarios'), controller.listar);
router.get('/:id', permisos('puede_gestionar_usuarios'), controller.obtener);
router.post('/', permisos('puede_gestionar_usuarios'), controller.crear);
router.put('/:id', permisos('puede_gestionar_usuarios'), controller.actualizar);
router.patch('/:id', permisos('puede_gestionar_usuarios'), controller.actualizar);
router.delete('/:id', permisos('puede_gestionar_usuarios'), permisos('puede_eliminar_archivos'), controller.eliminar);

export default router;
