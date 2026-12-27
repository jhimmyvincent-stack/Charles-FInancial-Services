import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';

const SESSION_MS = 60 * 60 * 1000;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;
const sha = (s) => createHash('sha256').update(s).digest('hex');

export function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${scryptSync(password, salt, 64).toString('hex')}`;
}

export function checkPassword(password, stored) {
  const [salt, hash] = stored.split(':').map((h) => Buffer.from(h, 'hex'));
  return timingSafeEqual(scryptSync(password, salt, 64), hash);
}

// Compared against when the email is unknown, so response time doesn't reveal who has an account.
const DUMMY = hashPassword(randomBytes(16).toString('hex'));

export function createAuth(db) {
  const fails = new Map();

  return {
    // Returns { user }, { locked: true } or {}.
    login(email, password) {
      const key = email.toLowerCase();
      const f = fails.get(key);
      if (f && f.count >= MAX_FAILS && Date.now() - f.at < LOCK_MS) return { locked: true };
      const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      const ok = checkPassword(password, user?.pass_hash ?? DUMMY);
      if (user && ok) { fails.delete(key); return { user }; }
      const expired = f && Date.now() - f.at >= LOCK_MS;
      fails.set(key, { count: (f && !expired ? f.count : 0) + 1, at: Date.now() });
      return {};
    },
    startSession(userId) {
      const token = randomBytes(32).toString('hex');
      db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
      db.prepare('INSERT INTO sessions VALUES (?,?,?,?)')
        .run(sha(token), userId, randomBytes(32).toString('hex'), Date.now() + SESSION_MS);
      return token;
    },
    // Looks up a session and extends it, so it ends after an hour of inactivity.
    session(token) {
      const row = db.prepare(`SELECT s.token_hash, s.csrf, u.id, u.role, u.name, u.email
        FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha(token), Date.now());
      if (row) db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(Date.now() + SESSION_MS, row.token_hash);
      return row;
    },
    endSession(tokenHash) { db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash); },
    changePassword(userId, password, keepHash) {
      db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(password), userId);
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(userId, keepHash);
    }
  };
}
