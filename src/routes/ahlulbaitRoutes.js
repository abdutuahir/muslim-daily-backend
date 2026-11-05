import express from 'express';
import * as ahlulbaitController from '../controllers/ahlulbaitController.js';

const router = express.Router();

router.get('/imams', ahlulbaitController.getImamsList);
router.get('/imams/:id', ahlulbaitController.getImamDetail);
router.get('/imams/count', ahlulbaitController.getImamsCount);

export default router;