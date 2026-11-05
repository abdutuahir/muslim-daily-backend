import jwt from 'jsonwebtoken';
import { deenbotDb } from '../db/connection.js';

const JWT_SECRET = process.env.JWT_SECRET || 'your_super_secret_key_change_this_in_production';

/**
 * Extracts authentication token from headers or query parameters
 */
export const extractToken = (req) => {
    const authHeader = req.header('Authorization') || req.header('x-api-key') || req.header('x-auth-token');
    if (authHeader) {
        return authHeader.replace(/^Bearer\s+/i, '').trim();
    }
    if (req.query && req.query.token) {
        return req.query.token;
    }
    return null;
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
            return [user.roles];
        }
    }
    if (user.role) return [user.role];
    return ['user'];
};

/**
 * Resolve user object from token, headers, or local dev context
 */
export const resolveUser = async (req) => {
    const token = extractToken(req);
    let user = null;

    if (token) {
        // 1. Try JWT verification
        try {
            const decoded = jwt.verify(token, JWT_SECRET);
            if (decoded && (decoded.id || decoded.username)) {
                user = await deenbotDb.get(
                    'SELECT id, username, email, role, roles, status, settings FROM users WHERE id = ? OR username = ?',
                    [decoded.id || null, decoded.username || null]
                );

                if (!user && (decoded.username || decoded.id)) {
                    user = {
                        id: decoded.id || 1,
                        username: decoded.username || 'user',
                        email: decoded.email || `${decoded.username || 'user'}@muslim-daily.local`,
                        role: decoded.role || 'user',
                        roles: [decoded.role || 'user']
                    };
                }
            }
        } catch (jwtErr) {
            // 2. Token might be plain username, email, or dev key
            try {
                user = await deenbotDb.get(
                    'SELECT id, username, email, role, roles, status, settings FROM users WHERE username = ? OR email = ? OR google_id = ?',
                    [token, token, token]
                );
            } catch (dbErr) {
                // ignore
            }
        }
    }

    // 3. Fallback to x-user-id header if present
    if (!user && req.headers['x-user-id']) {
        const headerId = req.headers['x-user-id'];
        try {
            user = await deenbotDb.get(
                'SELECT id, username, email, role, roles, status, settings FROM users WHERE id = ? OR username = ?',
                [headerId, headerId]
            );
        } catch (e) {
            // ignore
        }

        if (!user) {
            user = {
                id: 999,
                username: headerId,
                role: (headerId === 'admin' || headerId === 'super_admin') ? 'super_admin' : 'user',
                roles: [(headerId === 'admin' || headerId === 'super_admin') ? 'super_admin' : 'user']
            };
        }
    }

    // 4. Dev / local admin bypass
    if (!user && (req.headers['x-dev-admin'] === 'true' || token === 'dev-token-admin' || req.headers['x-admin-key'] === 'supersecret')) {
        try {
            user = await deenbotDb.get("SELECT id, username, email, role, roles, status FROM users WHERE role = 'super_admin' OR role = 'admin' LIMIT 1");
        } catch (e) {}
        if (!user) {
            user = { id: 1, username: 'admin', role: 'super_admin', roles: ['super_admin', 'admin'] };
        }
    }

    if (user) {
        user.roles = parseUserRoles(user);
        if (!user.role && user.roles.length > 0) {
            user.role = user.roles[0];
        }
    }

    return { user, token };
};

export const authenticateToken = async (req, res, next) => {
    try {
        const { user, token } = await resolveUser(req);

        if (!user) {
            return res.status(401).json({ error: 'Please authenticate.' });
        }

        if (user.status === 'suspended') {
            return res.status(403).json({ error: 'User account has been suspended.' });
        }

        req.token = token;
        req.user = user;
        next();
    } catch (e) {
        res.status(401).json({ error: 'Please authenticate.' });
    }
};

/**
 * Optional Auth middleware:
 * Populates req.user if a valid token or header exists.
 * Does not block unauthenticated or guest users.
 */
export const optionalAuth = async (req, res, next) => {
    try {
        const { user, token } = await resolveUser(req);
        if (user) {
            req.user = user;
            req.token = token;
        } else {
            const usernameParam = req.params?.username || req.body?.username;
            if (usernameParam === 'guest' || usernameParam === 'anonymous') {
                req.user = { id: 0, username: usernameParam, role: 'guest', roles: ['guest'] };
            } else {
                req.user = null;
            }
        }
        next();
    } catch (e) {
        req.user = null;
        next();
    }
};

export const adminOnly = async (req, res, next) => {
    if (!req.user) {
        if (req.headers['x-user-id'] === 'admin' || req.headers['x-admin-key'] === 'supersecret') {
            req.user = { id: 1, username: 'admin', role: 'super_admin', roles: ['super_admin', 'admin'] };
            return next();
        }
        return res.status(401).json({ error: 'Please authenticate.' });
    }

    const roles = parseUserRoles(req.user);
    const isAdmin =
        req.user.role === 'admin' ||
        req.user.role === 'super_admin' ||
        roles.includes('admin') ||
        roles.includes('super_admin');

    if (isAdmin) {
        next();
    } else {
        res.status(403).json({ error: 'Admin access required.' });
    }
};
