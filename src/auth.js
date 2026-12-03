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
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const got = crypto.scryptSync(String(pin), Buffer.from(salt, 'hex'), 32);
  return crypto.timingSafeEqual(got, Buffer.from(hash, 'hex'));
}

// The PIN's hash is part of what is signed, so changing or removing the PIN signs everyone out.
const sign = (shop, exp) =>
  crypto.createHmac('sha256', SECRET).update(`${shop.id}.${shop.pin_hash}.${exp}`).digest('base64url');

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
  res.cookie(`staff_${shop.id}`, `${exp}.${sign(shop, exp)}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure,
    maxAge: SESSION_MS,
  });
}

function hasSession(req, shop) {
  const raw = parseCookies(req)[`staff_${shop.id}`];
  if (!raw || !shop.pin_hash) return false;
  const [exp, mac] = raw.split('.');
  if (!mac || Number(exp) < Date.now()) return false;
  const want = Buffer.from(sign(shop, exp));
  const got = Buffer.from(mac);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

// ---- Owner sessions and small signed cookies ----

const mac = (text) => crypto.createHmac('sha256', SECRET).update(text).digest('base64url');
function sameMac(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
const cookieOptions = (req, maxAge) => ({ httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge });

// Packs a small object into a tamper-proof cookie value that expires.
// The cookie's name is part of what is signed, so one kind of cookie cannot stand in for another.
function seal(name, data, ttlMs) {
  const body = Buffer.from(JSON.stringify({ ...data, exp: Date.now() + ttlMs })).toString('base64url');
  return `${body}.${mac(`seal.${name}.${body}`)}`;
}

function unseal(name, raw) {
  const [body, sig] = String(raw || '').split('.');
  if (!body || !sig || !sameMac(sig, mac(`seal.${name}.${body}`))) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString());
    return data.exp > Date.now() ? data : null;
  } catch {
    return null;
  }
}

function setSealed(req, res, name, data, ttlMs) {
  res.cookie(name, seal(name, data, ttlMs), cookieOptions(req, ttlMs));
}

const readSealed = (req, name) => unseal(name, parseCookies(req)[name]);

function clearCookie(req, res, name) {
  res.clearCookie(name, { httpOnly: true, sameSite: 'lax', secure: req.secure });
}

// `version` rises each time the owner signs out, which ends every older session.
function startOwnerSession(req, res, owner) {
  setSealed(req, res, 'owner', { id: owner.id, v: owner.session_version || 0 }, SESSION_MS);
}

const ownerSession = (req) => readSealed(req, 'owner');

// Tiny in-memory limiter: at most `max` hits per `windowMs` per key.
function limiter(max, windowMs) {
  const hits = new Map();
  const recent = (key, now) => (hits.get(key) || []).filter((t) => now - t < windowMs);
  // Forget keys that have gone quiet so the map cannot grow without limit.
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const key of hits.keys()) if (recent(key, now).length === 0) hits.delete(key);
  }, windowMs);
  sweep.unref();
  return {
    blocked(key) {
      return recent(key, Date.now()).length >= max;
    },
    hit(key) {
      const now = Date.now();
      hits.set(key, [...recent(key, now), now]);
    },
  };
}

module.exports = { randomId, hashPin, checkPin, startSession, hasSession, limiter, setSealed, readSealed, clearCookie, parseCookies, sameMac, startOwnerSession, ownerSession };
