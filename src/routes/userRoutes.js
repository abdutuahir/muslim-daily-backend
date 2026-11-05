import express from 'express';
import * as userController from '../controllers/userController.js';
import { optionalAuth } from '../middleware/authMiddleware.js';

const router = express.Router();

router.get('/settings/:username', optionalAuth, userController.getSettings);
router.post('/settings', optionalAuth, userController.updateSettings);
router.post('/location', optionalAuth, userController.updateLocation);

router.get('/bookmarks/:username', optionalAuth, userController.getBookmarks);
router.post('/bookmarks/toggle', optionalAuth, userController.toggleBookmark);
router.post('/bookmarks/delete', optionalAuth, userController.deleteBookmark);

router.get('/favorites/:username', optionalAuth, userController.getFavorites);
router.post('/favorites/toggle', optionalAuth, userController.toggleFavorite);
router.post('/favorites/delete', optionalAuth, userController.deleteFavorite);

export default router;
