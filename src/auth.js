const crypto = require('node:crypto');

const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
if (!process.env.SESSION_SECRET) {
  console.warn('SESSION_SECRET not set: staff will be signed out whenever the server restarts.');
}
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;

const randomId = (bytes = 16) => crypto.randomBytes(bytes).toString('base64url');

function hashPin(pin) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}:${crypto.scryptSync(pin, salt, 32).toString('hex')}`;
}

function checkPin(pin, stored) {
  const [salt, hash] = stored.split(':');
  const got = crypto.scryptSync(String(pin), Buffer.from(salt, 'hex'), 32);
  return crypto.timingSafeEqual(got, Buffer.from(hash, 'hex'));
}

const sign = (shopId, exp) =>
  crypto.createHmac('sha256', SECRET).update(`${shopId}.${exp}`).digest('base64url');

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

function startSession(req, res, shop) {
  const exp = Date.now() + SESSION_MS;
  res.cookie(`staff_${shop.id}`, `${exp}.${sign(shop.id, exp)}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure,
    maxAge: SESSION_MS,
  });
}

function hasSession(req, shop) {
  const raw = parseCookies(req)[`staff_${shop.id}`];
  if (!raw) return false;
  const [exp, mac] = raw.split('.');
  if (!mac || Number(exp) < Date.now()) return false;
  const want = Buffer.from(sign(shop.id, exp));
  const got = Buffer.from(mac);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

// Tiny in-memory limiter: at most `max` hits per `windowMs` per key.
function limiter(max, windowMs) {
  const hits = new Map();
  return {
    blocked(key) {
      const now = Date.now();
      const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
      hits.set(key, list);
      return list.length >= max;
    },
    hit(key) {
      const list = hits.get(key) || [];
      list.push(Date.now());
      hits.set(key, list);
    },
  };
}

module.exports = { randomId, hashPin, checkPin, startSession, hasSession, limiter };
