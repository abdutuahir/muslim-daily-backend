const crypto = require('crypto');
const jwt = require('jsonwebtoken');

/**
 * Verifies Telegram Login payload integrity using HMAC-SHA256
 */
function verifyTelegramAuth(data, botToken) {
  const { hash, ...userData } = data;

  if (!hash || !botToken) return false;

  // 1. Sort fields alphabetically into 'key=value' format joined by '\n'
  const dataCheckString = Object.keys(userData)
    .sort()
    .map((key) => `${key}=${userData[key]}`)
    .join('\n');

  // 2. Derive secret key by taking SHA256 of the bot token
  const secretKey = crypto
    .createHash('sha256')
    .update(botToken)
    .digest();

  // 3. Calculate HMAC-SHA256 signature
  const calculatedHash = crypto
    .createHmac('sha256', secretKey)
    .update(dataCheckString)
    .digest('hex');

  // 4. Compare hash securely
  const isHashValid = crypto.timingSafeEqual(
    Buffer.from(calculatedHash, 'utf8'),
    Buffer.from(hash, 'utf8')
  );

  // 5. Check if auth data is older than 1 day (86400 seconds) to prevent replay attacks
  const now = Math.floor(Date.now() / 1000);
  const isAuthFresh = now - Number(userData.auth_date) < 86400;

  return isHashValid && isAuthFresh;
}

/**
 * Handle Telegram Auth Controller
 */
const telegramAuthHandler = async (req, res) => {
  try {
    const telegramData = req.body; // { id, first_name, username, photo_url, auth_date, hash }
    const botToken = process.env.TELEGRAM_BOT_TOKEN;

    const isValid = verifyTelegramAuth(telegramData, botToken);

    if (!isValid) {
      return res.status(401).json({ error: 'Invalid or expired authentication data.' });
    }

    const telegramId = telegramData.id;

    // --- YOUR DATABASE LOGIC HERE ---
    // Example:
    // let user = await User.findOne({ telegramId });
    // if (!user) {
    //   user = await User.create({
    //     telegramId,
    //     name: `${telegramData.first_name || ''} ${telegramData.last_name || ''}`.trim(),
    //     username: telegramData.username,
    //     photoUrl: telegramData.photo_url,
    //   });
    // }
    // ---------------------------------

    // Generate App JWT Token
    const appToken = jwt.sign(
      { userId: telegramId, username: telegramData.username },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    return res.status(200).json({
      message: 'Authentication successful',
      token: appToken,
      user: {
        id: telegramData.id,
        first_name: telegramData.first_name,
        username: telegramData.username,
        photo_url: telegramData.photo_url,
      },
    });
  } catch (error) {
    console.error('Telegram Auth Error:', error);
    return res.status(500).json({ error: 'Internal Server Error' });
  }
};

module.exports = { telegramAuthHandler };