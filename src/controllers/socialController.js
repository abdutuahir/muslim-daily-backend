import { deenbotDb } from '../db/connection.js';

export const createGroup = async (req, res) => {
    try {
        const { name, description, slug, category, avatar } = req.body;
        const username = req.user.username;

        const cleanSlug = slug || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
        const cleanAvatar = avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=0284c7&color=fff`;

        const result = await deenbotDb.run(
            `INSERT INTO community_groups (name, slug, description, category, avatar, created_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
            [name, cleanSlug, description || '', category || 'Worship', cleanAvatar, username]
        );

        const groupId = result.lastID;

        // Automatically join the creator to the group as owner
        await deenbotDb.run(
            'INSERT OR IGNORE INTO group_members (group_id, username, role, joined_at) VALUES (?, ?, "owner", CURRENT_TIMESTAMP)',
            [groupId, username]
        );

        res.status(201).json({
            id: groupId,
            name,
            slug: cleanSlug,
            description,
            category: category || 'Worship',
            avatar: cleanAvatar,
            members_count: 1,
        });
    } catch (error) {
        if (error.message && error.message.includes('UNIQUE constraint failed')) {
            return res.status(400).json({ error: 'Group name already exists' });
        }
        console.error('Create group error:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

export const getGroups = async (req, res) => {
    try {
        const groups = await deenbotDb.all(`
            SELECT g.*, COUNT(gm.username) as members_count 
            FROM community_groups g
            LEFT JOIN group_members gm ON g.id = gm.group_id
            GROUP BY g.id
            ORDER BY g.id ASC
        `);
        res.json(groups);
    } catch (error) {
        console.error('Get groups error:', error);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

export const getGroupById = async (req, res) => {
    try {
        const { groupId } = req.params;
        const group = await deenbotDb.get(`
            SELECT g.*, COUNT(gm.username) as members_count 
            FROM community_groups g
            LEFT JOIN group_members gm ON g.id = gm.group_id
            WHERE g.id = ?
            GROUP BY g.id
        `, [groupId]);
        if (!group) return res.status(404).json({ error: 'Group not found' });
        res.json(group);
    } catch (error) {
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

export const updateGroup = async (req, res) => {
    try {
        const { groupId } = req.params;
        const { name, description, category, avatar } = req.body;

        await deenbotDb.run(
            `UPDATE community_groups 
             SET name = COALESCE(?, name),
                 description = COALESCE(?, description),
                 category = COALESCE(?, category),
                 avatar = COALESCE(?, avatar),
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [name, description, category, avatar, groupId]
        );

        const updated = await deenbotDb.get('SELECT * FROM community_groups WHERE id = ?', [groupId]);
        res.json({ success: true, group: updated });
    } catch (error) {
        res.status(500).json({ error: 'Failed to update group' });
    }
};

export const deleteGroup = async (req, res) => {
    try {
        const { groupId } = req.params;
        await deenbotDb.run('DELETE FROM community_groups WHERE id = ?', [groupId]);
        await deenbotDb.run('DELETE FROM group_members WHERE group_id = ?', [groupId]);
        res.json({ success: true, message: 'Group deleted successfully' });
    } catch (error) {
        res.status(500).json({ error: 'Failed to delete group' });
    }
};

export const joinGroup = async (req, res) => {
    try {
        const { groupId } = req.body;
        const username = req.user.username;

        await deenbotDb.run(
            'INSERT INTO group_members (group_id, username, role, joined_at) VALUES (?, ?, "member", CURRENT_TIMESTAMP)',
            [groupId, username]
        );

        res.json({ message: 'Successfully joined group' });
    } catch (error) {
        if (error.message && error.message.includes('UNIQUE constraint failed')) {
            return res.status(400).json({ error: 'You are already a member of this group' });
        }
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

export const getGroupMembers = async (req, res) => {
    try {
        const { groupId } = req.params;
        const members = await deenbotDb.all(`
            SELECT gm.group_id as groupId, gm.username, gm.role as groupRole, gm.joined_at as joinedAt,
                   u.id as userId, u.email, u.avatar, u.roles, u.status
            FROM group_members gm
            LEFT JOIN users u ON gm.username = u.username
            WHERE gm.group_id = ?
        `, [groupId]);

        res.json({
            groupId: Number(groupId),
            total: members.length,
            members: members.map((m) => ({
                userId: m.userId || m.username,
                username: m.username,
                email: m.email || '',
                avatar: m.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(m.username)}&background=059669&color=fff`,
                groupRole: m.groupRole || 'member',
                status: m.status || 'active',
                joinedAt: m.joinedAt,
            })),
        });
    } catch (error) {
        console.error('Get group members error:', error);
        res.status(500).json({ error: 'Failed to fetch group members' });
    }
};

export const assignGroupMember = async (req, res) => {
    try {
        const { groupId } = req.params;
        const { username, userId, role = 'member' } = req.body;

        let targetUsername = username;
        if (!targetUsername && userId) {
            const u = await deenbotDb.get('SELECT username FROM users WHERE id = ?', [userId]);
            targetUsername = u?.username;
        }

        if (!targetUsername) {
            return res.status(400).json({ error: 'Username or userId is required' });
        }

        const exists = await deenbotDb.get(
            'SELECT * FROM group_members WHERE group_id = ? AND username = ?',
            [groupId, targetUsername]
        );

        if (exists) {
            await deenbotDb.run(
                'UPDATE group_members SET role = ? WHERE group_id = ? AND username = ?',
                [role, groupId, targetUsername]
            );
        } else {
            await deenbotDb.run(
                'INSERT INTO group_members (group_id, username, role, joined_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)',
                [groupId, targetUsername, role]
            );
        }

        res.json({ success: true, message: `Assigned role '${role}' to '${targetUsername}'` });
    } catch (error) {
        console.error('Assign member error:', error);
        res.status(500).json({ error: 'Failed to assign member' });
    }
};

export const removeGroupMember = async (req, res) => {
    try {
        const { groupId, userId } = req.params;
        let targetUsername = userId;

        if (!isNaN(Number(userId))) {
            const u = await deenbotDb.get('SELECT username FROM users WHERE id = ?', [userId]);
            if (u) targetUsername = u.username;
        }

        await deenbotDb.run(
            'DELETE FROM group_members WHERE group_id = ? AND username = ?',
            [groupId, targetUsername]
        );

        res.json({ success: true, message: 'Member removed from group' });
    } catch (error) {
        console.error('Remove member error:', error);
        res.status(500).json({ error: 'Failed to remove member' });
    }
};

export const createChallenge = async (req, res) => {
    try {
        const { groupId, title, description, type, targetValue, startDate, endDate } = req.body;
        const username = req.user.username;

        const result = await deenbotDb.run(
            'INSERT INTO challenges (group_id, title, description, type, target_value, start_date, end_date, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [groupId, title, description, type, targetValue, startDate, endDate, username]
        );

        const challengeId = result.lastID;
        res.status(201).json({ id: challengeId, title, description });
    } catch (error) {
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

export const getCommunityChallenges = async (req, res) => {
    try {
        const challenges = await deenbotDb.all(`
            SELECT c.*, g.name as group_name 
            FROM challenges c
            LEFT JOIN community_groups g ON c.group_id = g.id
            WHERE c.end_date >= ?
        `, [new Date().toISOString()]);
        res.json(challenges);
    } catch (error) {
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

export const updateChallengeProgress = async (req, res) => {
    try {
        const { challengeId, progress } = req.body;
        const username = req.user.username;

        await deenbotDb.run(
            `INSERT INTO challenge_participants (challenge_id, username, current_progress, updated_at) 
             VALUES (?, ?, ?, ?)
             ON CONFLICT(challenge_id, username) DO UPDATE SET 
             current_progress = current_progress + ?,
             updated_at = ?`,
            [challengeId, username, progress, new Date().toISOString(), progress, new Date().toISOString()]
        );

        const challenge = await deenbotDb.get('SELECT target_value FROM challenges WHERE id = ?', [challengeId]);
        const participant = await deenbotDb.get('SELECT current_progress FROM challenge_participants WHERE challenge_id = ? AND username = ?', [challengeId, username]);

        if (participant.current_progress >= challenge.target_value) {
            await deenbotDb.run(
                'UPDATE challenge_participants SET status = "completed" WHERE challenge_id = ? AND username = ?',
                [challengeId, username]
            );
        }

        res.json({ message: 'Progress updated' });
    } catch (error) {
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

export const getLeaderboard = async (req, res) => {
    try {
        const { challengeId } = req.params;
        const leaderboard = await deenbotDb.all(`
            SELECT username, current_progress, status 
            FROM challenge_participants 
            WHERE challenge_id = ? 
            ORDER BY current_progress DESC
            LIMIT 10
        `, [challengeId]);
        res.json(leaderboard);
    } catch (error) {
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

export const getGroupActivity = async (req, res) => {
    try {
        const { groupId } = req.params;
        const activities = await deenbotDb.all(`
            SELECT ua.* 
            FROM user_activities ua
            JOIN group_members gm ON ua.username = gm.username
            WHERE gm.group_id = ?
            ORDER BY ua.timestamp DESC
            LIMIT 50
        `, [groupId]);
        res.json(activities);
    } catch (error) {
        res.status(500).json({ error: 'Internal Server Error' });
    }
};
