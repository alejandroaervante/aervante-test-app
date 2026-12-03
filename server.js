const path = require('node:path');
const express = require('express');
const QRCode = require('qrcode');
const { openDb } = require('./src/db');
const auth = require('./src/auth');
const wallet = require('./src/wallet');
const google = require('./src/google');
const views = require('./src/views');

function createApp({ dbFile = process.env.DB_FILE || path.join(__dirname, 'data', 'app.db'), env = process.env, googleExchange = google.exchange } = {}) {
  const db = openDb(dbFile);
  const walletCfg = wallet.loadConfig(env);
  const googleCfg = google.loadConfig(env);
  const signupCode = env.SIGNUP_CODE || '';
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.urlencoded({ extended: false, limit: '10kb' }));
  app.use(express.json({ limit: '10kb' }));
  app.use(express.static(path.join(__dirname, 'public')));
  app.use('/vendor', express.static(path.join(__dirname, 'node_modules', 'jsqr', 'dist')));
  app.use('/fonts', express.static(path.join(__dirname, 'node_modules', '@fontsource-variable', 'inter', 'files'), { maxAge: '30d', immutable: true }));

  const q = {
    shopBySlug: db.prepare('SELECT * FROM shops WHERE slug = ?'),
    shopById: db.prepare('SELECT * FROM shops WHERE id = ?'),
    insertShop: db.prepare('INSERT INTO shops (id, slug, name, reward, stamps_required, color, pin_hash, created_at, owner_id) VALUES (?,?,?,?,?,?,?,?,?)'),
    shopsByOwner: db.prepare('SELECT * FROM shops WHERE owner_id = ? ORDER BY created_at'),
    setPin: db.prepare('UPDATE shops SET pin_hash = ? WHERE id = ?'),
    ownerById: db.prepare('SELECT * FROM owners WHERE id = ?'),
    ownerBySub: db.prepare('SELECT * FROM owners WHERE google_sub = ?'),
    insertOwner: db.prepare('INSERT INTO owners (id, google_sub, email, name, created_at) VALUES (?,?,?,?,?)'),
    touchOwner: db.prepare('UPDATE owners SET email = ?, name = ? WHERE id = ?'),
    cardById: db.prepare('SELECT * FROM cards WHERE id = ?'),
    cardByPhone: db.prepare('SELECT * FROM cards WHERE shop_id = ? AND phone = ?'),
    insertCard: db.prepare('INSERT INTO cards (id, shop_id, name, phone, auth_token, created_at, updated_at) VALUES (?,?,?,?,?,?,?)'),
    setCard: db.prepare('UPDATE cards SET stamps = ?, visits = ?, rewards = ?, updated_at = ? WHERE id = ?'),
    logEvent: db.prepare('INSERT INTO events (card_id, type, at, by) VALUES (?,?,?,?)'),
    membersByShop: db.prepare('SELECT * FROM members WHERE shop_id = ? AND removed_at IS NULL ORDER BY created_at'),
    memberById: db.prepare('SELECT * FROM members WHERE id = ? AND removed_at IS NULL'),
    memberByToken: db.prepare('SELECT * FROM members WHERE token = ? AND removed_at IS NULL'),
    insertMember: db.prepare('INSERT INTO members (id, shop_id, name, token, created_at) VALUES (?,?,?,?,?)'),
    removeMember: db.prepare('UPDATE members SET removed_at = ? WHERE id = ? AND shop_id = ?'),
    stampsBy: db.prepare(`SELECT e.by AS who, COUNT(*) AS stamps FROM events e JOIN cards c ON c.id = e.card_id
      WHERE c.shop_id = ? AND e.type = 'stamp' GROUP BY e.by`),
    stats: db.prepare('SELECT COUNT(*) AS members, COALESCE(SUM(visits),0) AS visits, COALESCE(SUM(rewards),0) AS rewards FROM cards WHERE shop_id = ?'),
    searchCards: db.prepare(`SELECT id, name, phone, stamps, visits, rewards FROM cards
      WHERE shop_id = ? AND (name LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\') ORDER BY updated_at DESC LIMIT 25`),
    tokensForCard: db.prepare('SELECT push_token FROM devices WHERE serial = ?'),
    upsertDevice: db.prepare('INSERT INTO devices (device_id, serial, push_token) VALUES (?,?,?) ON CONFLICT (device_id, serial) DO UPDATE SET push_token = excluded.push_token'),
    deviceExists: db.prepare('SELECT 1 FROM devices WHERE device_id = ? AND serial = ?'),
    deleteDevice: db.prepare('DELETE FROM devices WHERE device_id = ? AND serial = ?'),
    deleteToken: db.prepare('DELETE FROM devices WHERE push_token = ?'),
    updatedForDevice: db.prepare('SELECT c.id, c.updated_at FROM cards c JOIN devices d ON d.serial = c.id WHERE d.device_id = ? AND c.updated_at > ?'),
  };

  const baseUrl = (req) => (env.BASE_URL || env.RENDER_EXTERNAL_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  const qrSvg = (text) => QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  const pinLimit = auth.limiter(5, 15 * 60 * 1000);
  const formLimit = auth.limiter(30, 60 * 1000);

  const publicCard = (shop, card) => ({
    id: card.id,
    name: card.name,
    stamps: card.stamps,
    required: shop.stamps_required,
    visits: card.visits,
    rewards: card.rewards,
    full: card.stamps >= shop.stamps_required,
    status: wallet.statusText(shop, card),
  });

  function loadShop(req, res, next) {
    const shop = q.shopBySlug.get(String(req.params.slug));
    if (!shop) return res.status(404).send(views.message('Shop not found', 'That link does not match any shop.'));
    req.shop = shop;
    next();
  }

  // The signed-in owner, if their account still exists.
  const currentOwner = (req) => {
    const id = auth.ownerId(req);
    return id ? q.ownerById.get(id) || null : null;
  };
  const ownsShop = (req, shop) => !!shop.owner_id && currentOwner(req)?.id === shop.owner_id;
  // Owners manage their own shops; staff get in with the shop's PIN.
  // A team member signed in through their personal link, checked against the database
  // on every request so removing them takes effect at once.
  const currentMember = (req, shop) => {
    const id = auth.readSealed(req, `member_${shop.id}`)?.id;
    const member = id ? q.memberById.get(id) : null;
    return member && member.shop_id === shop.id ? member : null;
  };
  // Who is acting on this shop: the owner, a team member, or someone using the shared PIN.
  const actor = (req, shop) => {
    if (ownsShop(req, shop)) return { by: 'owner', name: 'Owner' };
    const member = currentMember(req, shop);
    if (member) return { by: member.id, name: member.name, member };
    if (auth.hasSession(req, shop)) return { by: 'pin', name: 'Staff' };
    return null;
  };
  const canManage = (req, shop) => !!actor(req, shop);

  function requireStaff(req, res, next) {
    req.actor = actor(req, req.shop);
    if (!req.actor) return res.status(401).json({ error: 'Please sign in again.' });
    next();
  }

  function requireOwner(req, res, next) {
    if (!ownsShop(req, req.shop)) return res.status(403).send(views.message('Owners only', 'Sign in with the Google account that created this card.'));
    next();
  }

  function createShop({ name, reward, stamps, color }, { ownerId = null, pin = '' } = {}) {
    let slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'shop';
    if (q.shopBySlug.get(slug)) slug += `-${auth.randomId(3).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`;
    const shop = { id: auth.randomId(8), slug };
    q.insertShop.run(shop.id, slug, name, reward, stamps, color.toLowerCase(), pin ? auth.hashPin(pin) : '', Date.now(), ownerId);
    return shop;
  }

  const homeOptions = (req) => {
    const owner = currentOwner(req);
    return { needsCode: !!signupCode, google: !!googleCfg, signedIn: !!owner, ownerEmail: owner ? owner.email || owner.name : '' };
  };

  function throttleForms(req, res, next) {
    if (formLimit.blocked(req.ip)) return res.status(429).send(views.message('Slow down', 'Too many attempts. Try again in a minute.'));
    formLimit.hit(req.ip);
    next();
  }

  // ---- Shop setup ----

  app.get('/', (req, res) => res.send(views.home(homeOptions(req))));

  app.post('/shops', throttleForms, (req, res) => {
    const b = req.body || {};
    const name = String(b.name || '').trim().slice(0, 40);
    const reward = String(b.reward || '').trim().slice(0, 40);
    const stamps = Number(b.stamps);
    const color = String(b.color || '');
    const pin = String(b.pin || '');
    const fail = (error) => res.status(400).send(views.home({ error, values: { name, reward, stamps: b.stamps, color }, ...homeOptions(req) }));

    if (signupCode && b.code !== signupCode) return fail('That invite code is not right.');
    if (!name || !reward) return fail('Enter a business name and a reward.');
    if (!Number.isInteger(stamps) || stamps < 3 || stamps > 12) return fail('Visits needed must be between 3 and 12.');
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) return fail('Pick a card colour.');
    const details = { name, reward, stamps, color };

    if (googleCfg) {
      // With Google sign-in on, the card belongs to an account instead of a PIN.
      const owner = currentOwner(req);
      if (owner) return res.redirect(303, `/s/${createShop(details, { ownerId: owner.id }).slug}`);
      auth.setSealed(req, res, 'pending_shop', details, 15 * 60 * 1000);
      return res.redirect(303, '/auth/google');
    }

    if (!/^\d{4,8}$/.test(pin)) return fail('The staff PIN must be 4 to 8 digits.');
    const shop = q.shopById.get(createShop(details, { pin }).id);
    auth.startSession(req, res, shop);
    res.redirect(303, `/s/${shop.slug}`);
  });

  // ---- Owner accounts (Google sign-in) ----

  const googleRedirect = (req) => `${baseUrl(req)}/auth/google/callback`;
  const signInFailed = (res, why) => res.status(400).send(views.message('Sign-in did not finish', why));

  app.get('/auth/google', (req, res) => {
    if (!googleCfg) return res.status(404).send(views.message('Not available', 'Google sign-in is not set up on this site yet.'));
    const state = auth.randomId(16);
    auth.setSealed(req, res, 'oauth_state', { state }, 10 * 60 * 1000);
    res.redirect(302, google.authUrl(googleCfg, googleRedirect(req), state));
  });

  app.get('/auth/google/callback', async (req, res) => {
    if (!googleCfg) return res.status(404).send(views.message('Not available', 'Google sign-in is not set up on this site yet.'));
    const expected = auth.readSealed(req, 'oauth_state')?.state;
    res.clearCookie('oauth_state');
    if (req.query.error) return signInFailed(res, 'Google sign-in was cancelled. Go back and try again.');
    if (!expected || req.query.state !== expected || !req.query.code) return signInFailed(res, 'That sign-in link expired. Go back and try again.');

    let profile;
    try {
      profile = await googleExchange(googleCfg, String(req.query.code), googleRedirect(req));
    } catch (err) {
      console.error(err.message);
      return signInFailed(res, 'Google could not confirm your account. Go back and try again.');
    }

    let owner = q.ownerBySub.get(profile.sub);
    if (owner) {
      q.touchOwner.run(profile.email, profile.name, owner.id);
    } else {
      owner = { id: auth.randomId(12) };
      q.insertOwner.run(owner.id, profile.sub, profile.email, profile.name, Date.now());
    }
    auth.startOwnerSession(req, res, owner.id);

    // Finish the card they were making before being sent to Google.
    const pending = auth.readSealed(req, 'pending_shop');
    res.clearCookie('pending_shop');
    if (pending) return res.redirect(303, `/s/${createShop(pending, { ownerId: owner.id }).slug}`);
    res.redirect(303, '/dashboard');
  });

  app.get('/dashboard', (req, res) => {
    const owner = currentOwner(req);
    if (!owner) return res.redirect(303, googleCfg ? '/auth/google' : '/');
    const shops = q.shopsByOwner.all(owner.id);
    if (shops.length === 1) return res.redirect(303, `/s/${shops[0].slug}`);
    res.send(views.dashboard({ owner, shops: shops.map((shop) => ({ shop, stats: q.stats.get(shop.id) })) }));
  });

  app.post('/logout', (req, res) => {
    res.clearCookie('owner');
    res.redirect(303, '/');
  });

  // ---- Client: join and card ----

  app.get('/j/:slug', loadShop, (req, res) => res.send(views.join({ shop: req.shop })));

  app.post('/j/:slug', loadShop, throttleForms, (req, res) => {
    const name = String(req.body?.name || '').trim().slice(0, 40);
    const phone = String(req.body?.phone || '').replace(/\D/g, '');
    const fail = (error) => res.status(400).send(views.join({ shop: req.shop, error, values: { name, phone: req.body?.phone } }));
    if (!name) return fail('Enter your first name.');
    if (phone.length < 7 || phone.length > 15) return fail('Enter a valid mobile number.');

    let card = q.cardByPhone.get(req.shop.id, phone);
    if (!card) {
      card = { id: auth.randomId(16) };
      const now = Date.now();
      q.insertCard.run(card.id, req.shop.id, name, phone, auth.randomId(24), now, now);
    }
    res.redirect(303, `/c/${card.id}`);
  });

  function loadCard(req, res, next) {
    const card = q.cardById.get(String(req.params.id));
    if (!card) return res.status(404).send(views.message('Card not found', 'That link does not match any card.'));
    req.card = card;
    req.shop = q.shopById.get(card.shop_id);
    next();
  }

  app.get('/c/:id', loadCard, async (req, res) => {
    res.send(views.card({
      shop: req.shop,
      card: req.card,
      qrSvg: await qrSvg(`${baseUrl(req)}/c/${req.card.id}`),
      walletEnabled: !!walletCfg,
    }));
  });

  app.get('/api/cards/:id', loadCard, (req, res) => {
    res.set('Cache-Control', 'no-store').json(publicCard(req.shop, req.card));
  });

  async function sendPass(req, res, shop, card) {
    const buf = await wallet.buildPass(walletCfg, shop, card, baseUrl(req));
    res.set({
      'Content-Type': 'application/vnd.apple.pkpass',
      'Content-Disposition': 'attachment; filename="loyalty.pkpass"',
      'Last-Modified': new Date(card.updated_at).toUTCString(),
      'Cache-Control': 'no-store',
    }).send(buf);
  }

  app.get('/c/:id/pass.pkpass', loadCard, async (req, res) => {
    if (!walletCfg) return res.status(404).send(views.message('Not available', 'Apple Wallet is not set up for this card yet.'));
    await sendPass(req, res, req.shop, req.card);
  });

  // ---- Staff: scanner ----

  const loginOptions = (shop) => ({ shop, google: !!googleCfg && !!shop.owner_id, hasPin: !!shop.pin_hash });
  const MEMBER_MS = 180 * 24 * 60 * 60 * 1000;

  app.get('/s/:slug', loadShop, async (req, res) => {
    const who = actor(req, req.shop);
    if (!who) return res.send(views.staffLogin(loginOptions(req.shop)));
    const joinUrl = `${baseUrl(req)}/j/${req.shop.slug}`;
    const owner = who.by === 'owner' ? currentOwner(req) : null;
    const stamps = new Map(q.stampsBy.all(req.shop.id).map((row) => [row.who, row.stamps]));
    const team = owner ? q.membersByShop.all(req.shop.id).map((m) => ({
      id: m.id, name: m.name, stamps: stamps.get(m.id) || 0, link: `${baseUrl(req)}/t/${m.token}`,
    })) : [];
    res.send(views.staff({
      shop: req.shop,
      stats: q.stats.get(req.shop.id),
      joinUrl,
      joinQr: await qrSvg(joinUrl),
      walletEnabled: !!walletCfg,
      owner,
      shopCount: owner ? q.shopsByOwner.all(owner.id).length : 0,
      hasPin: !!req.shop.pin_hash,
      team,
      actingAs: who.member ? who.name : '',
    }));
  });

  // ---- Team: each person gets their own link, and the owner can remove it ----

  app.post('/s/:slug/team', loadShop, requireOwner, (req, res) => {
    const name = String(req.body?.name || '').trim().slice(0, 30);
    if (name && q.membersByShop.all(req.shop.id).length < 50) {
      q.insertMember.run(auth.randomId(8), req.shop.id, name, auth.randomId(24), Date.now());
    }
    res.redirect(303, `/s/${req.shop.slug}#team`);
  });

  app.post('/s/:slug/team/:id/remove', loadShop, requireOwner, (req, res) => {
    q.removeMember.run(Date.now(), String(req.params.id), req.shop.id);
    res.redirect(303, `/s/${req.shop.slug}#team`);
  });

  // A team member opens their personal link once and stays signed in on that phone.
  app.get('/t/:token', (req, res) => {
    const member = q.memberByToken.get(String(req.params.token));
    const shop = member ? q.shopById.get(member.shop_id) : null;
    if (!shop) return res.status(404).send(views.message('Link not active', 'This team link has been removed. Ask the owner for a new one.'));
    auth.setSealed(req, res, `member_${shop.id}`, { id: member.id }, MEMBER_MS);
    res.redirect(303, `/s/${shop.slug}`);
  });

  app.post('/s/:slug/login', loadShop, (req, res) => {
    const key = `${req.shop.id}:${req.ip}`;
    if (pinLimit.blocked(key)) {
      return res.status(429).send(views.staffLogin({ ...loginOptions(req.shop), error: 'Too many wrong PINs. Try again in 15 minutes.' }));
    }
    if (!auth.checkPin(req.body?.pin || '', req.shop.pin_hash)) {
      pinLimit.hit(key);
      return res.status(401).send(views.staffLogin({ ...loginOptions(req.shop), error: 'That PIN is not right.' }));
    }
    auth.startSession(req, res, req.shop);
    res.redirect(303, `/s/${req.shop.slug}`);
  });

  // The owner sets (or removes) the PIN their staff use at the counter.
  app.post('/s/:slug/pin', loadShop, requireOwner, (req, res) => {
    const pin = String(req.body?.pin || '');
    if (pin && !/^\d{4,8}$/.test(pin)) return res.status(400).send(views.message('PIN not saved', 'A staff PIN must be 4 to 8 digits. Go back and try again.'));
    q.setPin.run(pin ? auth.hashPin(pin) : '', req.shop.id);
    res.redirect(303, `/s/${req.shop.slug}#team`);
  });

  app.get('/s/:slug/poster', loadShop, async (req, res) => {
    const joinUrl = `${baseUrl(req)}/j/${req.shop.slug}`;
    res.send(views.poster({ shop: req.shop, joinUrl, qrSvg: await qrSvg(joinUrl) }));
  });

  app.get('/api/s/:slug/clients', loadShop, requireStaff, (req, res) => {
    const term = `%${String(req.query.q || '').trim().replace(/[\\%_]/g, '\\$&')}%`;
    res.json({ clients: q.searchCards.all(req.shop.id, term, term), stats: q.stats.get(req.shop.id) });
  });

  // Accepts a card id or the full card URL from the QR code.
  function cardFromBody(req) {
    const raw = String(req.body?.card || '');
    const id = raw.includes('/c/') ? raw.split('/c/').pop().split(/[/?#]/)[0] : raw;
    const card = q.cardById.get(id);
    return card && card.shop_id === req.shop.id ? card : null;
  }

  const actions = {
    stamp(shop, c) {
      if (c.stamps >= shop.stamps_required) return null;
      return { stamps: c.stamps + 1, visits: c.visits + 1, rewards: c.rewards };
    },
    unstamp(shop, c) {
      if (c.stamps < 1) return null;
      return { stamps: c.stamps - 1, visits: Math.max(0, c.visits - 1), rewards: c.rewards };
    },
    redeem(shop, c) {
      if (c.stamps < shop.stamps_required) return null;
      return { stamps: 0, visits: c.visits, rewards: c.rewards + 1 };
    },
  };

  app.post('/api/s/:slug/:action', loadShop, requireStaff, (req, res, next) => {
    const action = actions[req.params.action];
    if (!action) return next();
    const card = cardFromBody(req);
    if (!card) return res.status(404).json({ error: 'That is not a card for this shop.' });

    const change = action(req.shop, card);
    if (change) {
      const now = Date.now();
      q.setCard.run(change.stamps, change.visits, change.rewards, now, card.id);
      q.logEvent.run(card.id, req.params.action, now, req.actor.by);
      Object.assign(card, change, { updated_at: now });
      wallet.pushUpdate(walletCfg, q.tokensForCard.all(card.id).map((d) => d.push_token), (t) => q.deleteToken.run(t));
    }
    res.json({ changed: !!change, card: publicCard(req.shop, card), stats: q.stats.get(req.shop.id) });
  });

  // ---- Apple Wallet web service (called by iPhones, not people) ----

  function walletAuth(req, res, next) {
    const card = q.cardById.get(String(req.params.serial));
    const token = (req.get('authorization') || '').replace(/^ApplePass\s+/i, '');
    if (!walletCfg || req.params.passType !== walletCfg.passTypeId || !card || token !== card.auth_token) {
      return res.sendStatus(401);
    }
    req.card = card;
    next();
  }

  app.post('/wallet/v1/devices/:device/registrations/:passType/:serial', walletAuth, (req, res) => {
    const pushToken = String(req.body?.pushToken || '');
    if (!/^[0-9a-fA-F]{16,200}$/.test(pushToken)) return res.sendStatus(400);
    const existed = !!q.deviceExists.get(req.params.device, req.card.id);
    q.upsertDevice.run(req.params.device, req.card.id, pushToken);
    res.sendStatus(existed ? 200 : 201);
  });

  app.delete('/wallet/v1/devices/:device/registrations/:passType/:serial', walletAuth, (req, res) => {
    q.deleteDevice.run(req.params.device, req.card.id);
    res.sendStatus(200);
  });

  app.get('/wallet/v1/devices/:device/registrations/:passType', (req, res) => {
    const since = Number(req.query.passesUpdatedSince) || 0;
    const rows = q.updatedForDevice.all(req.params.device, since);
    if (rows.length === 0) return res.sendStatus(204);
    res.json({
      serialNumbers: rows.map((r) => r.id),
      lastUpdated: String(Math.max(...rows.map((r) => r.updated_at))),
    });
  });

  app.get('/wallet/v1/passes/:passType/:serial', walletAuth, async (req, res) => {
    const since = Date.parse(req.get('if-modified-since') || '');
    if (since && Math.floor(req.card.updated_at / 1000) * 1000 <= since) return res.sendStatus(304);
    await sendPass(req, res, q.shopById.get(req.card.shop_id), req.card);
  });

  app.post('/wallet/v1/log', (req, res) => {
    for (const line of (req.body?.logs || []).slice(0, 20)) console.warn('Wallet log:', String(line).slice(0, 500));
    res.sendStatus(200);
  });

  app.use((req, res) => res.status(404).send(views.message('Page not found', 'That page does not exist.')));
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).send(views.message('Something went wrong', 'Please try again.'));
  });

  app.locals.db = db;
  app.locals.walletEnabled = !!walletCfg;
  app.locals.googleEnabled = !!googleCfg;
  return app;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const app = createApp();
  app.listen(port, () => {
    console.log(`Stampcard running on http://localhost:${port}`);
    console.log(app.locals.googleEnabled ? 'Google sign-in: on' : 'Google sign-in: not configured (shops use a staff PIN), see README');
    console.log(app.locals.walletEnabled ? 'Apple Wallet: connected' : 'Apple Wallet: not configured (web cards only), see README');
  });
}

module.exports = { createApp };
