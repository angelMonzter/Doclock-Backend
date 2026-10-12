import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { login, perfil } from '../controllers/authController.js';
import auth from '../middleware/auth.js';

const router = Router();

router.post('/login', rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { msg: 'Demasiados intentos. Intenta más tarde' },
}), login);
router.get('/me', auth, perfil);

export default router;
