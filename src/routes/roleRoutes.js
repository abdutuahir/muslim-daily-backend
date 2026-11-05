import express from 'express';
import { deenbotDb } from '../db/connection.js';
import {
  authenticateUser,
  requirePermission,
  SYSTEM_ROLES,
  ALL_PERMISSIONS,
} from '../middleware/rbacMiddleware.js';

const router = express.Router();

router.use(authenticateUser);

/**
 * GET /api/roles
 * Full RBAC system roles and permission matrix
 */
router.get('/', (req, res) => {
  res.json({
    roles: SYSTEM_ROLES,
    allPermissions: ALL_PERMISSIONS,
  });
});

/**
 * GET /api/roles/permissions
 */
router.get('/permissions', (req, res) => {
  res.json({ permissions: ALL_PERMISSIONS });
});

/**
 * GET /api/audit
 * Immutable security audit trail
 */
router.get('/audit', requirePermission('audit:read'), async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 100, 500);
    const logs = await deenbotDb.all(
      `SELECT id, user_id as userId, actor_name as userName, action, category, target_id as targetId, details, ts as timestamp
       FROM audit_logs
       ORDER BY id DESC
       LIMIT ?`,
      [limit]
    );

    res.json({
      total: logs.length,
      auditLogs: logs.map((l) => {
        let parsedDetails = {};
        try {
          parsedDetails = typeof l.details === 'string' ? JSON.parse(l.details) : l.details;
        } catch (e) {
          parsedDetails = { raw: l.details };
        }
        return {
          id: String(l.id),
          timestamp: l.timestamp || new Date().toISOString(),
          userId: String(l.userId || ''),
          userName: l.userName || 'System',
          action: l.action,
          category: l.category || 'auth',
          targetId: l.targetId,
          details: parsedDetails,
        };
      }),
    });
  } catch (err) {
    console.error('Fetch audit logs error:', err);
    res.status(500).json({ error: 'Failed to fetch audit logs' });
  }
});

export default router;
