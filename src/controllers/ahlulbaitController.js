import { ahlulbaitDb } from "../db/connection.js";

export const getImamsList = async (req, res) => {
    try {
        const { page = 1, limit = 10 } = req.query;
        const startIndex = (page - 1) * limit;
        const endIndex = startIndex + limit;
        const paginatedImams = await ahlulbaitDb.all('SELECT * FROM imams'); //LIMIT ? OFFSET ?', [limit, startIndex]);

        res.json({ success: true, imams: paginatedImams });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
}

export const getImamDetail = async (req, res) => {
    try {
        const { id } = req.params;
        const imam = await ahlulbaitDb.get('SELECT * FROM imams WHERE id = ?', [id]);
        res.json({ success: true, imam });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
}

export const getImamsCount = async (req, res) => {
    try {
        const count = await ahlulbaitDb.get('SELECT COUNT(*) as count FROM imams');
        res.json({ success: true, count: count.count });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
}
