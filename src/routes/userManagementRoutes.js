import express from 'express';
import bcrypt from 'bcryptjs';
import { deenbotDb } from '../db/connection.js';
import {
  authenticateUser,
  requirePermission,
  parseUserRoles,
} from '../middleware/rbacMiddleware.js';

const router = express.Router();

router.use(authenticateUser);

/**
 * Log audit helper
 */
const logAudit = async (userId, actorName, action, category, targetId, details) => {
  try {
    await deenbotDb.run(
      `INSERT INTO audit_logs (user_id, actor_name, action, category, target_id, details)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [userId || null, actorName || 'System', action, category || 'user', String(targetId || ''), JSON.stringify(details || {})]
    );
  } catch (e) {
    console.warn('Audit log write error:', e.message);
  }
};

/**
 * GET /api/admin/users
 * Lists users with filtering by search, role, status
 */
router.get('/', requirePermission('users:read'), async (req, res) => {
  try {
    const { search, role, status, limit = 100, offset = 0 } = req.query;

    let query = 'SELECT id, username, email, roles, role, avatar, provider, status, last_login_at, created_at, updated_at FROM users WHERE 1=1';
    const params = [];

    if (search) {
      query += ' AND (username LIKE ? OR email LIKE ?)';
      params.push(`%${search}%`, `%${search}%`);
    }

    if (status && status !== 'all') {
      query += ' AND status = ?';
      params.push(status);
    }

    query += ' ORDER BY id DESC LIMIT ? OFFSET ?';
    params.push(Number(limit), Number(offset));

    let rows = await deenbotDb.all(query, params);

    // Filter by role in JavaScript since roles can be stored as JSON array
    if (role && role !== 'all') {
      rows = rows.filter((u) => {
        const roles = parseUserRoles(u);
        return roles.includes(role);
      });
    }

    // Attach group memberships
    for (const u of rows) {
      u.roles = parseUserRoles(u);
      u.groups = await deenbotDb.all(
        `SELECT g.id as groupId, g.name as groupName, gm.role
         FROM group_members gm
         JOIN community_groups g ON gm.group_id = g.id
         WHERE gm.username = ?`,
        [u.username]
      );
    }

    const totalCount = await deenbotDb.get('SELECT COUNT(*) as count FROM users');

    res.json({
      success: true,
      total: totalCount ? totalCount.count : rows.length,
      users: rows,
    });
  } catch (err) {
    console.error('List users error:', err);
    res.status(500).json({ error: 'Failed to retrieve users' });
  }
});

/**
 * GET /api/admin/users/:id
 */
router.get('/:id', requirePermission('users:read'), async (req, res) => {
  try {
    const user = await deenbotDb.get(
      'SELECT id, username, email, roles, role, avatar, provider, status, last_login_at, created_at FROM users WHERE id = ?',
      [req.params.id]
    );
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    user.roles = parseUserRoles(user);
    user.groups = await deenbotDb.all(
      `SELECT g.id as groupId, g.name as groupName, gm.role, gm.joined_at as joinedAt
       FROM group_members gm
       JOIN community_groups g ON gm.group_id = g.id
       WHERE gm.username = ?`,
      [user.username]
    );

    res.json({ success: true, user });
  } catch (err) {
    console.error('Get user error:', err);
    res.status(500).json({ error: 'Failed to retrieve user' });
  }
});

/**
 * POST /api/admin/users
 * Admin creates user
 */
router.post('/', requirePermission('users:create'), async (req, res) => {
  const { username, email, password, roles, status, avatar } = req.body;

  if (!username || !email) {
    return res.status(400).json({ error: 'Username and email are required' });
  }

  try {
    const existing = await deenbotDb.get(
      'SELECT id FROM users WHERE username = ? OR email = ?',
      [username, email]
    );
    if (existing) {
      return res.status(409).json({ error: 'Username or email already exists' });
    }

    const hashedPassword = await bcrypt.hash(password || 'default_password123', 8);
    const assignedRoles = Array.isArray(roles) && roles.length > 0 ? JSON.stringify(roles) : JSON.stringify(['user']);
    const finalAvatar = avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(username)}&background=059669&color=fff`;

    const result = await deenbotDb.run(
      `INSERT INTO users (username, email, password, roles, role, avatar, provider, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'user', ?, 'local', ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [username, email, hashedPassword, assignedRoles, finalAvatar, status || 'active']
    );

    await logAudit(req.user.id, req.user.username, 'USER_CREATE', 'user', result.lastID, { username, email, roles });

    const newUser = await deenbotDb.get('SELECT id, username, email, roles, avatar, status FROM users WHERE id = ?', [result.lastID]);
    newUser.roles = parseUserRoles(newUser);

    res.status(201).json({ success: true, user: newUser });
  } catch (err) {
    console.error('Create user error:', err);
    res.status(500).json({ error: 'Failed to create user' });
  }
});

/**
 * PUT /api/admin/users/:id
 * Admin updates user
 */
router.put('/:id', requirePermission('users:edit'), async (req, res) => {
  const { id } = req.params;
  const { username, email, roles, status, avatar } = req.body;

  try {
    const user = await deenbotDb.get('SELECT * FROM users WHERE id = ?', [id]);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const assignedRoles = Array.isArray(roles) ? JSON.stringify(roles) : user.roles;
    const finalAvatar = avatar !== undefined ? avatar : user.avatar;
    const finalStatus = status !== undefined ? status : user.status;
    const finalUsername = username || user.username;
    const finalEmail = email || user.email;

    await deenbotDb.run(
      `UPDATE users 
       SET username = ?, email = ?, roles = ?, avatar = ?, status = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [finalUsername, finalEmail, assignedRoles, finalAvatar, finalStatus, id]
    );

    await logAudit(req.user.id, req.user.username, 'USER_UPDATE', 'user', id, { username: finalUsername, roles });

    const updated = await deenbotDb.get('SELECT id, username, email, roles, avatar, status FROM users WHERE id = ?', [id]);
    updated.roles = parseUserRoles(updated);

    res.json({ success: true, user: updated });
  } catch (err) {
    console.error('Update user error:', err);
    res.status(500).json({ error: 'Failed to update user' });
  }
});

/**
 * PATCH /api/admin/users/:id/status
 * Quickly toggles active / suspended
 */
router.patch('/:id/status', requirePermission('users:edit'), async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;

  if (status !== 'active' && status !== 'suspended') {
    return res.status(400).json({ error: "Status must be 'active' or 'suspended'" });
  }

  // Prevent self-suspension
  if (String(req.user.id) === String(id)) {
    return res.status(400).json({ error: 'Cannot suspend your own account' });
  }

  try {
    const user = await deenbotDb.get('SELECT id, username FROM users WHERE id = ?', [id]);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    await deenbotDb.run(
      'UPDATE users SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [status, id]
    );

    await logAudit(req.user.id, req.user.username, status === 'active' ? 'USER_ACTIVATE' : 'USER_SUSPEND', 'user', id, { status });

    res.json({ success: true, status });
  } catch (err) {
    console.error('Update status error:', err);
    res.status(500).json({ error: 'Failed to update status' });
  }
});

/**
 * DELETE /api/admin/users/:id
 */
router.delete('/:id', requirePermission('users:delete'), async (req, res) => {
  const { id } = req.params;

  // Prevent self-deletion
  if (String(req.user.id) === String(id)) {
    return res.status(400).json({ error: 'Cannot delete your own account' });
  }

  try {
    const user = await deenbotDb.get('SELECT id, username, roles FROM users WHERE id = ?', [id]);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Safeguard: prevent deleting the last super admin
    const roles = parseUserRoles(user);
    if (roles.includes('super_admin')) {
      const allUsers = await deenbotDb.all('SELECT roles FROM users WHERE status = "active"');
      const superAdmins = allUsers.filter((u) => parseUserRoles(u).includes('super_admin'));
      if (superAdmins.length <= 1) {
        return res.status(400).json({ error: 'Cannot delete the last active Super Administrator' });
      }
    }

    await deenbotDb.run('DELETE FROM users WHERE id = ?', [id]);
    await deenbotDb.run('DELETE FROM group_members WHERE username = ?', [user.username]);

    await logAudit(req.user.id, req.user.username, 'USER_DELETE', 'user', id, { username: user.username });

    res.json({ success: true, message: `User '${user.username}' deleted successfully` });
  } catch (err) {
    console.error('Delete user error:', err);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

export default router;
