import express from 'express';
import * as prayerController from '../controllers/prayerController.js';
import { optionalAuth } from '../middleware/authMiddleware.js';
import { validateRequest, schemas } from '../middleware/validation.js';

const router = express.Router();

// Public prayer times
router.get('/times', prayerController.getPrayerTimes);
router.get('/weekly-prayers/:weekStart', prayerController.getWeeklyPrayerTimes);

// Hybrid / authenticated prayer tracking (accessible by guest or authenticated users)
router.get('/status/:username/:date', optionalAuth, prayerController.getPrayerStatus);
router.post('/log-activity', optionalAuth, validateRequest(schemas.prayer.log), prayerController.updatePrayerLog);
router.post('/update', optionalAuth, prayerController.updatePrayerLog);
router.get('/weekly/:username', optionalAuth, prayerController.getWeeklyStats);
router.get('/monthly/:username/:month', optionalAuth, prayerController.getMonthlyStats);
router.get('/analysis/:username', optionalAuth, prayerController.getAdvancedAnalysis);
router.get('/qada/:username', optionalAuth, prayerController.getQadaStats);

export default router;
