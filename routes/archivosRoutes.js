import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import * as controller from '../controllers/archivosController.js';
import { vaciar } from '../controllers/papeleraController.js';
import { estadisticas } from '../controllers/estadisticasController.js';
import auth from '../middleware/auth.js';
import permisos from '../middleware/permisos.js';
import upload, { uploadLote } from '../middleware/upload.js';

const router = Router();
const ver = permisos('puede_ver_archivos');
const editar = permisos('puede_editar_archivos');
const eliminar = permisos('puede_eliminar_archivos');
const limiteCarga = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 60,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { msg: 'Demasiadas cargas. Intenta más tarde' },
});

router.use(auth);
router.get('/', ver, controller.listar);
router.get('/resumen', ver, controller.resumen);
router.get('/estadisticas', ver, estadisticas);
router.get('/papelera', ver, controller.papelera);
router.post('/papelera/vaciar', ver, permisos('puede_vaciar_papelera'), vaciar);
router.get('/:id', ver, controller.obtener);
router.get('/:id/versiones', ver, controller.versiones);
router.get('/:id/descarga', ver, controller.descargar);
router.get('/:id/versiones/:versionId/descarga', ver, controller.descargar);
router.post('/', permisos('puede_subir_archivos'), limiteCarga, upload, controller.crear);
router.post('/lote', permisos('puede_subir_archivos'), limiteCarga, uploadLote, controller.crearLote);
router.patch('/:id', editar, controller.actualizar);
router.put('/:id', editar, controller.actualizar);
router.post('/:id/versiones', editar, limiteCarga, upload, controller.reemplazar);
router.post('/:id/versiones/:versionId/restaurar', editar, controller.restaurarVersion);
router.delete('/:id', eliminar, controller.eliminar);
router.post('/:id/restaurar', eliminar, controller.restaurar);

export default router;
