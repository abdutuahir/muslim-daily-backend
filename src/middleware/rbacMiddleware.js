import jwt from 'jsonwebtoken';
import { deenbotDb } from '../db/connection.js';

export const SYSTEM_ROLES = [
  {
    id: 'super_admin',
    name: 'Super Administrator',
    description: 'Unrestricted authority across all server entities, users, groups, and audit telemetry.',
    permissions: [
      'users:read', 'users:create', 'users:edit', 'users:delete',
      'groups:read', 'groups:manage',
      'roles:read', 'audit:read',
      'content:moderate', 'content:verify',
      'apps:publish', 'settings:manage',
    ],
  },
  {
    id: 'admin',
    name: 'System Administrator',
    description: 'Manages user accounts, community circles, content moderation, and audit logs.',
    permissions: [
      'users:read', 'users:create', 'users:edit',
      'groups:read', 'groups:manage',
      'roles:read', 'audit:read',
      'content:moderate',
    ],
  },
  {
    id: 'scholar',
    name: 'Islamic Scholar & Mufti',
    description: 'Verifies authentic hadith, approves tafsir explanations, and moderates spiritual discussions.',
    permissions: [
      'users:read',
      'groups:read',
      'roles:read',
      'content:verify', 'content:moderate',
    ],
  },
  {
    id: 'developer',
    name: 'MiniApp Developer',
    description: 'Accesses developer APIs, registers mini app hooks, and analyzes integration metrics.',
    permissions: [
      'users:read',
      'groups:read',
      'roles:read',
      'apps:publish',
    ],
  },
  {
    id: 'moderator',
    name: 'Community Halqa Moderator',
    description: 'Moderates study circle activities, spiritual challenges, and community discussions.',
    permissions: [
      'users:read',
      'groups:read', 'groups:manage',
      'content:moderate',
    ],
  },
  {
    id: 'user',
    name: 'Community Worshipper',
    description: 'Regular worshipper tracking prayers, fasting, Quran goals, and participating in study circles.',
    permissions: [
      'groups:read',
    ],
  },
];

export const ALL_PERMISSIONS = [
  { id: 'users:read', category: 'User Management', label: 'View Users Directory', description: 'Can view user accounts and status.' },
  { id: 'users:create', category: 'User Management', label: 'Create Users', description: 'Can create or invite new user accounts.' },
  { id: 'users:edit', category: 'User Management', label: 'Edit Users & Roles', description: 'Can update roles and account attributes.' },
  { id: 'users:delete', category: 'User Management', label: 'Delete Users', description: 'Can delete user accounts.' },
  { id: 'groups:read', category: 'Study Circles', label: 'View Groups & Halqas', description: 'Can browse study circles and rosters.' },
  { id: 'groups:manage', category: 'Study Circles', label: 'Manage Groups & Rosters', description: 'Can create groups and assign member roles.' },
  { id: 'roles:read', category: 'Access Control', label: 'View RBAC Matrix', description: 'Can inspect role definitions and capabilities.' },
  { id: 'audit:read', category: 'Compliance', label: 'View Security Audit Logs', description: 'Can view immutable audit trail logs.' },
  { id: 'content:moderate', category: 'Moderation', label: 'Moderate Community Content', description: 'Can moderate study circle posts and challenges.' },
  { id: 'content:verify', category: 'Scholarly Verification', label: 'Verify Islamic Scholarly Content', description: 'Can verify Tafsir and Hadith annotations.' },
  { id: 'apps:publish', category: 'Developer Ecosystem', label: 'Publish Mini Apps', description: 'Can publish and update mini apps.' },
  { id: 'settings:manage', category: 'System', label: 'Manage Server Settings', description: 'Can alter system configuration.' },
];

const GROUP_ROLE_HIERARCHY = {
  owner: 4,
  admin: 3,
  member: 2,
  viewer: 1,
};

/**
 * Parses user roles safely from JSON or string
 */
export const parseUserRoles = (user) => {
  if (!user) return ['user'];
  if (Array.isArray(user.roles)) return user.roles;
  if (typeof user.roles === 'string') {
    try {
      const parsed = JSON.parse(user.roles);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch (e) {
      // not json, single string role
      return [user.roles];
    }
  }
  if (user.role) return [user.role];
  return ['user'];
};

/**
 * Evaluates whether a user holds a given permission
 */
export const checkUserPermission = (user, permission) => {
  if (!user || user.status === 'suspended') return false;
  const roles = parseUserRoles(user);
  if (roles.includes('super_admin')) return true;

  for (const roleId of roles) {
    const roleDef = SYSTEM_ROLES.find((r) => r.id === roleId);
    if (roleDef && roleDef.permissions.includes(permission)) {
      return true;
    }
  }
  return false;
};

/**
 * Authenticate JWT token and attach rich user and active group context
 */
export const authenticateUser = async (req, res, next) => {
  try {
    const authHeader = req.header('Authorization') || req.header('x-api-key');
    const token = authHeader ? authHeader.replace(/^Bearer\s+/i, '').trim() : null;

    let user = null;

    if (token) {
      // Try verifying JWT token
      try {
        const decoded = jwt.verify(
          token,
          process.env.JWT_SECRET || 'your_super_secret_key_change_this_in_production'
        );
        if (decoded && decoded.id) {
          user = await deenbotDb.get('SELECT * FROM users WHERE id = ?', [decoded.id]);
        }
      } catch (jwtErr) {
        // Fallback: check if token is username or google_id
        user = await deenbotDb.get(
          'SELECT * FROM users WHERE username = ? OR google_id = ? OR email = ?',
          [token, token, token]
        );
      }
    }

    // Optional user ID header in dev environment
    if (!user && req.headers['x-user-id']) {
      user = await deenbotDb.get('SELECT * FROM users WHERE id = ? OR username = ?', [
        req.headers['x-user-id'],
        req.headers['x-user-id'],
      ]);
    }

    if (!user) {
      // Dev mode default fallback: default to sheikh abdu edris in local development
      user = await deenbotDb.get('SELECT * FROM users WHERE username = ?', ['abdu_edris']);
    }

    if (!user) {
      return res.status(401).json({ error: 'Unauthorized', message: 'Authentication required' });
    }

    if (user.status === 'suspended') {
      return res.status(403).json({ error: 'Forbidden', message: 'User account has been suspended.' });
    }

    user.parsedRoles = parseUserRoles(user);

    // Resolve user's group memberships
    const userGroups = await deenbotDb.all(
      `SELECT g.id as groupId, g.name as groupName, gm.role, gm.joined_at as joinedAt
       FROM group_members gm
       JOIN community_groups g ON gm.group_id = g.id
       WHERE gm.username = ?`,
      [user.username]
    );
    user.groups = userGroups || [];

    // Resolve active group
    const explicitGroupId = req.headers['x-group-id'];
    if (explicitGroupId) {
      req.activeGroup = await deenbotDb.get('SELECT * FROM community_groups WHERE id = ?', [explicitGroupId]);
    } else if (user.groups.length > 0) {
      req.activeGroup = await deenbotDb.get('SELECT * FROM community_groups WHERE id = ?', [user.groups[0].groupId]);
    }

    req.token = token;
    req.user = user;
    next();
  } catch (err) {
    console.error('Auth error:', err);
    res.status(401).json({ error: 'Unauthorized', message: 'Invalid authentication credentials.' });
  }
};

/**
 * Middleware factory for checking fine-grained permission
 */
export const requirePermission = (permission) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized', message: 'Authentication required' });
    }

    if (!checkUserPermission(req.user, permission)) {
      return res.status(403).json({
        error: 'Forbidden',
        message: `Insufficient permissions. Required permission: '${permission}'.`,
      });
    }

    next();
  };
};

/**
 * Middleware factory for checking role membership
 */
export const requireRole = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const roles = parseUserRoles(req.user);
    if (roles.includes('super_admin')) return next();

    const hasMatch = allowedRoles.some((r) => roles.includes(r));
    if (!hasMatch) {
      return res.status(403).json({
        error: 'Forbidden',
        message: `Requires one of roles: [${allowedRoles.join(', ')}]. Current: [${roles.join(', ')}]`,
      });
    }
    next();
  };
};

/**
 * Middleware factory for checking group-level role
 */
export const requireGroupRole = (minRole = 'member') => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const roles = parseUserRoles(req.user);
    if (roles.includes('super_admin')) return next();

    if (!req.activeGroup) {
      return res.status(400).json({ error: 'BadRequest', message: 'No active group selected' });
    }

    const membership = req.user.groups?.find((g) => g.groupId === req.activeGroup.id);
    if (!membership) {
      return res.status(403).json({
        error: 'Forbidden',
        message: `You are not a member of group '${req.activeGroup.name}'.`,
      });
    }

    const userLevel = GROUP_ROLE_HIERARCHY[membership.role] || 0;
    const requiredLevel = GROUP_ROLE_HIERARCHY[minRole] || 0;

    if (userLevel < requiredLevel) {
      return res.status(403).json({
        error: 'Forbidden',
        message: `Requires group role '${minRole}' or higher. Current: '${membership.role}'.`,
      });
    }

    next();
  };
};
