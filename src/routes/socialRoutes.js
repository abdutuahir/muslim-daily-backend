import express from 'express';
import * as socialController from '../controllers/socialController.js';
import { authenticateUser } from '../middleware/rbacMiddleware.js';

const router = express.Router();

// Groups
router.get('/groups', authenticateUser, socialController.getGroups);
router.get('/groups/:groupId', authenticateUser, socialController.getGroupById);
router.post('/groups', authenticateUser, socialController.createGroup);
router.put('/groups/:groupId', authenticateUser, socialController.updateGroup);
router.delete('/groups/:groupId', authenticateUser, socialController.deleteGroup);

router.post('/groups/join', authenticateUser, socialController.joinGroup);
router.get('/groups/:groupId/members', authenticateUser, socialController.getGroupMembers);
router.post('/groups/:groupId/members', authenticateUser, socialController.assignGroupMember);
router.delete('/groups/:groupId/members/:userId', authenticateUser, socialController.removeGroupMember);

router.get('/groups/:groupId/activity', authenticateUser, socialController.getGroupActivity);

// Challenges
router.post('/challenges', authenticateUser, socialController.createChallenge);
router.get('/challenges', authenticateUser, socialController.getCommunityChallenges);
router.post('/challenges/progress', authenticateUser, socialController.updateChallengeProgress);
router.get('/challenges/:challengeId/leaderboard', authenticateUser, socialController.getLeaderboard);

export default router;
