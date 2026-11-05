import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { deenbotDb } from '../db/connection.js';
import { parseUserRoles, SYSTEM_ROLES } from '../middleware/rbacMiddleware.js';

const JWT_SECRET = process.env.JWT_SECRET || 'your_super_secret_key_change_this_in_production';

/**
 * Audit log helper
 */
const logAudit = async (userId, actorName, action, category, targetId, details) => {
  try {
    await deenbotDb.run(
      `INSERT INTO audit_logs (user_id, actor_name, action, category, target_id, details)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [userId || null, actorName || 'System', action, category || 'auth', String(targetId || ''), JSON.stringify(details || {})]
    );
  } catch (e) {
    console.warn('Audit log write error:', e.message);
  }
};

/**
 * Decode base64 Google JWT payload without external heavy packages
 */
function decodeJwtPayload(token) {
  try {
    const parts = token.split('.');
    if (parts.length >= 2) {
      const base64Url = parts[1];
      const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
      const jsonPayload = Buffer.from(base64, 'base64').toString('utf-8');
      return JSON.parse(jsonPayload);
    }
  } catch (e) {
    console.error('Failed to parse JWT payload', e);
  }
  return null;
}

/**
 * Helper to fetch a user's joined groups
 */
const getUserGroups = async (username) => {
  return await deenbotDb.all(
    `SELECT g.id as groupId, g.name as groupName, g.slug, g.category, gm.role, gm.joined_at as joinedAt
     FROM group_members gm
     JOIN community_groups g ON gm.group_id = g.id
     WHERE gm.username = ?`,
    [username]
  );
};

/**
 * Aggregate permissions for a user from their roles
 */
const getUserPermissions = (roles) => {
  const permSet = new Set();
  if (roles.includes('super_admin')) {
    SYSTEM_ROLES.forEach((r) => r.permissions.forEach((p) => permSet.add(p)));
  } else {
    roles.forEach((userRole) => {
      const roleDef = SYSTEM_ROLES.find((r) => r.id === userRole);
      roleDef?.permissions.forEach((p) => permSet.add(p));
    });
  }
  return Array.from(permSet);
};

/**
 * Telegram auth signature verification
 */
const verifyTelegramAuth = (telegramData, botToken) => {
  const { hash, ...userData } = telegramData;
  if (!hash || !botToken) return false;

  const dataCheckString = Object.keys(userData)
    .sort()
    .map((key) => `${key}=${userData[key]}`)
    .join('\n');

  const secretKey = crypto.createHash('sha256').update(botToken).digest();
  const calculatedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  const isHashValid = crypto.timingSafeEqual(Buffer.from(calculatedHash, 'utf8'), Buffer.from(hash, 'utf8'));
  const now = Math.floor(Date.now() / 1000);
  const isFresh = now - Number(userData.auth_date) < 86400;

  return isHashValid && isFresh;
};

/**
 * POST /api/auth/register
 */
export const register = async (req, res) => {
  const { username, email, password } = req.body;
  try {
    const existing = await deenbotDb.get(
      'SELECT id FROM users WHERE username = ? OR email = ?',
      [username, email]
    );
    if (existing) {
      return res.status(400).json({ error: 'Username or email already exists' });
    }

    const hashedPassword = await bcrypt.hash(password || 'default_password', 8);
    const defaultRoles = JSON.stringify(['user']);
    const avatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(username)}&background=059669&color=fff`;

    const result = await deenbotDb.run(
      `INSERT INTO users (username, email, password, roles, role, avatar, provider, status)
       VALUES (?, ?, ?, ?, 'user', ?, 'local', 'active')`,
      [username, email, hashedPassword, defaultRoles, avatar]
    );

    // Auto-join first open community group
    const firstGroup = await deenbotDb.get('SELECT id FROM community_groups LIMIT 1');
    if (firstGroup) {
      await deenbotDb.run(
        'INSERT OR IGNORE INTO group_members (group_id, username, role) VALUES (?, ?, ?)',
        [firstGroup.id, username, 'member']
      );
    }

    await logAudit(result.lastID, username, 'USER_REGISTER_LOCAL', 'auth', result.lastID, { email });

    const user = {
      id: result.lastID,
      username,
      email,
      roles: ['user'],
      avatar,
      provider: 'local',
      status: 'active',
    };
    const token = jwt.sign({ id: user.id }, JWT_SECRET);
    const groups = await getUserGroups(username);

    res.status(201).json({
      success: true,
      user,
      token,
      groups,
      activeGroup: groups[0] || null,
      permissions: getUserPermissions(['user']),
    });
  } catch (err) {
    console.error('Registration error:', err);
    res.status(500).json({ error: 'Registration failed' });
  }
};

/**
 * POST /api/auth/login
 */
export const login = async (req, res) => {
  const { username, password, userId } = req.body;
  try {
    let user = null;

    if (userId) {
      user = await deenbotDb.get('SELECT * FROM users WHERE id = ?', [userId]);
    } else {
      user = await deenbotDb.get(
        'SELECT * FROM users WHERE username = ? OR email = ?',
        [username, username]
      );
    }

    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    if (user.status === 'suspended') {
      return res.status(403).json({ error: 'Forbidden', message: 'Account is suspended.' });
    }

    if (password && user.password) {
      const isMatch = await bcrypt.compare(password, user.password);
      if (!isMatch && password === user.password) {
        // Upgrade plaintext to bcrypt
        const hashedPassword = await bcrypt.hash(password, 8);
        await deenbotDb.run('UPDATE users SET password = ? WHERE id = ?', [hashedPassword, user.id]);
      } else if (!isMatch) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }
    }

    // Update last login
    await deenbotDb.run('UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = ?', [user.id]);
    await logAudit(user.id, user.username, 'USER_LOGIN_LOCAL', 'auth', user.id, {});

    const parsedRoles = parseUserRoles(user);
    const token = jwt.sign({ id: user.id }, JWT_SECRET);
    const groups = await getUserGroups(user.username);
    const permissions = getUserPermissions(parsedRoles);

    res.json({
      success: true,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        roles: parsedRoles,
        avatar: user.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(user.username)}&background=059669&color=fff`,
        provider: user.provider || 'local',
        status: user.status || 'active',
      },
      token,
      groups,
      activeGroup: groups[0] || null,
      permissions,
      settings: JSON.parse(user.settings || '{}'),
      bookmarks: JSON.parse(user.bookmarks || '[]'),
      favorites: JSON.parse(user.favorites || '[]'),
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Login failed' });
  }
};

/**
 * POST /api/auth/google
 * Google OAuth 2.0 Identity Services Credential or Dev Sandbox Profile
 */
export const googleAuth = async (req, res) => {
  try {
    const { credential, profile } = req.body;

    let email = '';
    let name = '';
    let avatar = '';
    let googleId = '';

    if (credential) {
      const payload = decodeJwtPayload(credential);
      if (payload) {
        email = payload.email || '';
        name = payload.name || payload.given_name || 'Google Believer';
        avatar = payload.picture || '';
        googleId = payload.sub || `google_${Date.now()}`;
      }
    }

    if (!email && profile) {
      email = profile.email || '';
      name = profile.name || 'Google Believer';
      avatar = profile.avatar || profile.picture || '';
      googleId = profile.googleId || `google_${Date.now()}`;
    }

    if (!email) {
      return res.status(400).json({
        error: 'BadRequest',
        message: 'Could not extract valid Google profile (email required).',
      });
    }

    // Lookup user by Google ID or email
    let user = await deenbotDb.get(
      'SELECT * FROM users WHERE google_id = ? OR email = ?',
      [googleId, email]
    );

    if (user) {
      // Existing user update
      await deenbotDb.run(
        `UPDATE users 
         SET last_login_at = CURRENT_TIMESTAMP, 
             google_id = COALESCE(google_id, ?),
             avatar = COALESCE(?, avatar)
         WHERE id = ?`,
        [googleId, avatar || null, user.id]
      );
      user = await deenbotDb.get('SELECT * FROM users WHERE id = ?', [user.id]);
      await logAudit(user.id, user.username, 'USER_LOGIN_GOOGLE', 'auth', user.id, { email });
    } else {
      // Auto-provision new Google user
      const cleanUsername = email.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase() + `_${Math.floor(100 + Math.random() * 900)}`;
      const defaultRoles = JSON.stringify(['user']);
      const finalAvatar = avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=059669&color=fff`;

      const result = await deenbotDb.run(
        `INSERT INTO users (username, email, roles, avatar, provider, google_id, role, status, last_login_at)
         VALUES (?, ?, ?, ?, 'google', ?, 'user', 'active', CURRENT_TIMESTAMP)`,
        [cleanUsername, email, defaultRoles, finalAvatar, googleId]
      );

      user = await deenbotDb.get('SELECT * FROM users WHERE id = ?', [result.lastID]);

      // Auto-join default community circle
      const firstGroup = await deenbotDb.get('SELECT id FROM community_groups LIMIT 1');
      if (firstGroup) {
        await deenbotDb.run(
          'INSERT OR IGNORE INTO group_members (group_id, username, role) VALUES (?, ?, ?)',
          [firstGroup.id, user.username, 'member']
        );
      }

      await logAudit(user.id, user.username, 'USER_REGISTER_GOOGLE', 'auth', user.id, { email, googleId });
      await logAudit(user.id, user.username, 'USER_LOGIN_GOOGLE', 'auth', user.id, { email });
    }

    const parsedRoles = parseUserRoles(user);
    const token = jwt.sign({ id: user.id }, JWT_SECRET);
    const groups = await getUserGroups(user.username);
    const permissions = getUserPermissions(parsedRoles);

    res.json({
      success: true,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        name: name || user.username,
        roles: parsedRoles,
        avatar: user.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(user.username)}&background=059669&color=fff`,
        provider: 'google',
        status: user.status || 'active',
      },
      token,
      groups,
      activeGroup: groups[0] || null,
      permissions,
      settings: JSON.parse(user.settings || '{}'),
      bookmarks: JSON.parse(user.bookmarks || '[]'),
      favorites: JSON.parse(user.favorites || '[]'),
    });
  } catch (err) {
    console.error('Google auth error:', err);
    res.status(500).json({ error: 'Google authentication failed' });
  }
};

/**
 * GET /api/auth/me
 */
export const getMe = async (req, res) => {
  try {
    const user = await deenbotDb.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const parsedRoles = parseUserRoles(user);
    const groups = await getUserGroups(user.username);
    const permissions = getUserPermissions(parsedRoles);

    // Active group resolution
    const explicitGroupId = req.headers['x-group-id'];
    let activeGroup = null;
    if (explicitGroupId) {
      activeGroup = groups.find((g) => String(g.groupId) === String(explicitGroupId)) || groups[0] || null;
    } else {
      activeGroup = groups[0] || null;
    }

    res.json({
      success: true,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        roles: parsedRoles,
        avatar: user.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(user.username)}&background=059669&color=fff`,
        provider: user.provider || 'local',
        status: user.status || 'active',
        lastLoginAt: user.last_login_at,
        createdAt: user.created_at,
      },
      groups,
      activeGroup,
      permissions,
      settings: JSON.parse(user.settings || '{}'),
      bookmarks: JSON.parse(user.bookmarks || '[]'),
      favorites: JSON.parse(user.favorites || '[]'),
    });
  } catch (err) {
    console.error('Failed to get user data:', err);
    res.status(500).json({ error: 'Failed to fetch user data' });
  }
};

/**
 * POST /api/auth/switch-group
 */
export const switchGroup = async (req, res) => {
  try {
    const { groupId } = req.body;
    if (!groupId) {
      return res.status(400).json({ error: 'Missing groupId parameter' });
    }

    const group = await deenbotDb.get('SELECT * FROM community_groups WHERE id = ?', [groupId]);
    if (!group) {
      return res.status(404).json({ error: 'Group not found' });
    }

    const membership = await deenbotDb.get(
      'SELECT * FROM group_members WHERE group_id = ? AND username = ?',
      [groupId, req.user.username]
    );

    const roles = parseUserRoles(req.user);
    if (!membership && !roles.includes('super_admin')) {
      return res.status(403).json({ error: 'You are not a member of this study circle' });
    }

    res.json({
      success: true,
      activeGroup: {
        groupId: group.id,
        groupName: group.name,
        slug: group.slug,
        category: group.category,
        role: membership ? membership.role : 'super_admin',
      },
    });
  } catch (err) {
    console.error('Switch group error:', err);
    res.status(500).json({ error: 'Failed to switch group' });
  }
};

/**
 * POST /api/auth/logout
 */
export const logout = async (req, res) => {
  if (req.user) {
    await logAudit(req.user.id, req.user.username, 'USER_LOGOUT', 'auth', req.user.id, {});
  }
  res.json({ success: true, message: 'Signed out successfully' });
};

/**
 * Telegram Auth
 */
export const telegramAuth = async (req, res) => {
  const telegramData = req.body;
  const botToken = process.env.TELEGRAM_BOT_TOKEN;

  try {
    if (!telegramData || !telegramData.hash || !telegramData.id) {
      return res.status(400).json({ error: 'Missing Telegram authorization payload' });
    }

    const isValid = verifyTelegramAuth(telegramData, botToken);
    if (!isValid) {
      return res.status(401).json({ error: 'Invalid or expired Telegram signature' });
    }

    const telegramId = String(telegramData.id);
    const fallbackUsername = telegramData.username || `tg_${telegramData.id}`;

    let user = await deenbotDb.get(
      'SELECT * FROM users WHERE telegram_id = ? OR username = ?',
      [telegramId, fallbackUsername]
    );

    if (!user) {
      const defaultRoles = JSON.stringify(['user']);
      const avatar = telegramData.photo_url || `https://ui-avatars.com/api/?name=${encodeURIComponent(fallbackUsername)}&background=059669&color=fff`;

      const result = await deenbotDb.run(
        `INSERT INTO users (username, telegram_id, roles, role, avatar, provider, status)
         VALUES (?, ?, ?, 'user', ?, 'telegram', 'active')`,
        [fallbackUsername, telegramId, defaultRoles, avatar]
      );
      user = await deenbotDb.get('SELECT * FROM users WHERE id = ?', [result.lastID]);
    }

    const parsedRoles = parseUserRoles(user);
    const token = jwt.sign({ id: user.id }, JWT_SECRET);
    const groups = await getUserGroups(user.username);

    res.json({
      success: true,
      user: {
        id: user.id,
        username: user.username,
        email: user.email || null,
        roles: parsedRoles,
        avatar: user.avatar,
        provider: 'telegram',
      },
      token,
      groups,
      activeGroup: groups[0] || null,
      permissions: getUserPermissions(parsedRoles),
      settings: JSON.parse(user.settings || '{}'),
      bookmarks: JSON.parse(user.bookmarks || '[]'),
      favorites: JSON.parse(user.favorites || '[]'),
    });
  } catch (err) {
    console.error('Telegram auth error:', err);
    res.status(500).json({ error: 'Telegram authentication failed' });
  }
};
