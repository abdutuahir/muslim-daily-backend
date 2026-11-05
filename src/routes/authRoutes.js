import express from 'express';
import * as authController from '../controllers/authController.js';
import { authenticateUser } from '../middleware/rbacMiddleware.js';

const router = express.Router();

router.post('/register', authController.register);
router.post('/login', authController.login);
router.post('/google', authController.googleAuth);
router.post('/telegram', authController.telegramAuth);

router.get('/me', authenticateUser, authController.getMe);
router.post('/switch-group', authenticateUser, authController.switchGroup);
router.post('/logout', authenticateUser, authController.logout);

export default router;
