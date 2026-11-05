import express from 'express';
import * as analyticsController from '../controllers/analyticsController.js';
import { optionalAuth } from '../middleware/authMiddleware.js';

const router = express.Router();

router.post('/log', optionalAuth, analyticsController.logActivity);
router.get('/history/:username', optionalAuth, analyticsController.getActivityHistory);
router.get('/stats/:username', optionalAuth, analyticsController.getStats);

// enhanced analytics
router.get('/summary/:username', optionalAuth, analyticsController.getSummary);
router.get('/streak/:username', optionalAuth, analyticsController.getStreak);
router.get('/categories/:username', optionalAuth, analyticsController.getTopCategories);

export default router;
