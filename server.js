const path = require('node:path');
const express = require('express');
const QRCode = require('qrcode');
const { openDb } = require('./src/db');
const auth = require('./src/auth');
const wallet = require('./src/wallet');
const google = require('./src/google');
const stripe = require('./src/stripe');
const reminders = require('./src/reminders');
const views = require('./src/views');

const TRIAL_DAYS = 30;
const DEMO_SLUG = '_demo';

function createApp({ dbFile = process.env.DB_FILE || path.join(__dirname, 'data', 'app.db'), env = process.env, googleExchange = google.exchange, stripeApi = stripe, pushUpdate = wallet.pushUpdate, webPush = null, googleWallet = require('./src/gwallet') } = {}) {
  const gwCfg = googleWallet.loadConfig(env);
  const db = openDb(dbFile);
  const walletCfg = wallet.loadConfig(env);
  const googleCfg = google.loadConfig(env);
  const billingCfg = stripe.loadConfig(env);
  const signupCode = env.SIGNUP_CODE || '';
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  // Response hardening: nothing private is cached, pages cannot be framed, and only our own scripts run.
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://accounts.google.com https://checkout.stripe.com https://billing.stripe.com",
    });
    if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });
  // One address for people: page visits on any other host (www, the old address) move to BASE_URL.
  // Wallet passes already on phones keep calling the host they were issued from, so /wallet/ stays put.
  const home = env.CANONICAL_REDIRECT && env.BASE_URL ? new URL(env.BASE_URL) : null;
  app.use((req, res, next) => {
    if (!home || req.hostname === home.hostname || req.method !== 'GET' || req.path.startsWith('/wallet/')) return next();
    res.redirect(301, home.origin + req.originalUrl);
  });

  // Changes must come from our own pages. Apple's Wallet service and Stripe call in directly and are exempt;
  // each proves itself another way (a card's token, a signed payload).
  app.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.path.startsWith('/wallet/') || req.path === '/stripe/webhook') return next();
    const site = req.get('sec-fetch-site');
    const origin = req.get('origin');
    let foreign = !!site && site !== 'same-origin' && site !== 'none';
    if (!foreign && origin) {
      try { foreign = new URL(origin).host !== req.get('host'); } catch { foreign = true; }
    }
    if (foreign) return res.status(403).send(views.message('Request blocked', 'That request did not come from this site.'));
    next();
  });
  // Stripe signs the exact bytes it sent, so that one route keeps the body unparsed.
  app.use('/stripe/webhook', express.raw({ type: '*/*', limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '10kb' }));
  app.use(express.json({ limit: '10kb' }));
  app.use(express.static(path.join(__dirname, 'public')));
  app.get('/vendor/jsQR.js', (req, res) => res.sendFile(path.join(__dirname, 'node_modules', 'jsqr', 'dist', 'jsQR.js')));
  // Everything below is a page or API answer that may hold private data.
  app.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.use('/fonts', express.static(path.join(__dirname, 'node_modules', '@fontsource-variable', 'inter', 'files'), { maxAge: '30d', immutable: true }));
  app.use('/fonts', express.static(path.join(__dirname, 'node_modules', '@fontsource-variable', 'bricolage-grotesque', 'files'), { maxAge: '30d', immutable: true }));

  // Browser notifications, for phones without Apple Wallet (Android mostly).
  const vapid = env.VAPID_PUBLIC && env.VAPID_PRIVATE ? { publicKey: env.VAPID_PUBLIC, privateKey: env.VAPID_PRIVATE } : null;
  const sendWeb = webPush || ((sub, payload) => require('web-push').sendNotification(sub, payload, {
    vapidDetails: { subject: 'mailto:info@aervante.com', ...vapid }, TTL: 24 * 60 * 60,
  }));

  const q = {
    subsForCard: db.prepare('SELECT * FROM push_subs WHERE card_id = ?'),
    upsertSub: db.prepare('INSERT INTO push_subs (endpoint, card_id, p256dh, auth, created_at) VALUES (?,?,?,?,?) ON CONFLICT (endpoint) DO UPDATE SET card_id = excluded.card_id, p256dh = excluded.p256dh, auth = excluded.auth'),
    deleteSub: db.prepare('DELETE FROM push_subs WHERE endpoint = ?'),
    shopBySlug: db.prepare('SELECT * FROM shops WHERE slug = ?'),
    shopById: db.prepare('SELECT * FROM shops WHERE id = ?'),
    insertShop: db.prepare('INSERT INTO shops (id, slug, name, reward, stamps_required, color, pin_hash, created_at, owner_id, kind) VALUES (?,?,?,?,?,?,?,?,?,?)'),
    shopsByOwner: db.prepare('SELECT * FROM shops WHERE owner_id = ? ORDER BY created_at'),
    shopBySub: db.prepare('SELECT * FROM shops WHERE stripe_sub = ?'),
    setBilling: db.prepare('UPDATE shops SET stripe_customer = ?, stripe_sub = ?, sub_status = ? WHERE id = ?'),
    setSubStatus: db.prepare('UPDATE shops SET sub_status = ? WHERE id = ?'),
    setReminders: db.prepare('UPDATE shops SET kind = ?, remind_days = ?, remind_text = ? WHERE id = ?'),
    setVisit: db.prepare('UPDATE cards SET last_visit_at = ? WHERE id = ?'),
    setReminder: db.prepare('UPDATE cards SET reminder = ?, reminded_at = ?, remind_count = remind_count + 1, updated_at = ? WHERE id = ?'),
    // Cards with a Wallet pass on a phone that have had a visit and no reminder since.
    remindable: db.prepare(`SELECT c.* FROM cards c
      WHERE c.last_visit_at IS NOT NULL AND (c.reminded_at IS NULL OR c.reminded_at < c.last_visit_at)
        AND (c.gwallet = 1 OR EXISTS (SELECT 1 FROM devices d WHERE d.serial = c.id) OR EXISTS (SELECT 1 FROM push_subs p WHERE p.card_id = c.id)) LIMIT 2000`),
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
    // Stamps a person gave, less the ones they took back.
    stampsBy: db.prepare(`SELECT e.by AS who, SUM(CASE e.type WHEN 'stamp' THEN 1 ELSE -1 END) AS stamps
      FROM events e JOIN cards c ON c.id = e.card_id
      WHERE c.shop_id = ? AND e.type IN ('stamp', 'unstamp') GROUP BY e.by`),
    bumpOwnerSession: db.prepare('UPDATE owners SET session_version = session_version + 1 WHERE id = ?'),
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
  // Caps wrong PINs per shop however many addresses they come from.
  const shopPinLimit = auth.limiter(20, 60 * 60 * 1000);
  // Trims to a length without cutting an emoji in half.
  // The 0-9 value of a decimal digit from any script: such digits sit in runs of ten in Unicode.
  const digitValue = (d) => {
    const code = d.codePointAt(0);
    for (let base = code; base > code - 10; base--) {
      if (!/\p{Nd}/u.test(String.fromCodePoint(base - 1))) return code - base;
    }
    return 0;
  };
  const clip = (value, max) => Array.from(String(value || '').trim()).slice(0, max).join('').trim();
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
    reward: shop.reward,
    lastVisit: card.last_visit_at || null,
    birthday: card.birthday || '',
  });

  // Keeps a card saved in Google Wallet in step. "buzz" also sends it as a notification.
  function syncGoogle(req, shop, card, buzz = '') {
    if (!gwCfg || !card.gwallet) return;
    const base = req ? baseUrl(req) : (env.BASE_URL || '').replace(/\/$/, '');
    Promise.resolve()
      .then(() => googleWallet.update(gwCfg, shop, card, base))
      .then((saved) => (saved && buzz ? googleWallet.message(gwCfg, card, shop.name, buzz) : null))
      .catch((err) => console.error(err.message));
  }

  // Sends a notification to every browser that asked for them on this card.
  function notify(req, shop, card, body) {
    if (!vapid) return;
    const base = req ? baseUrl(req) : (env.BASE_URL || '').replace(/\/$/, '');
    const payload = JSON.stringify({ title: shop.name, body, url: `${base}/c/${card.id}`, tag: card.id });
    for (const sub of q.subsForCard.all(card.id)) {
      Promise.resolve()
        .then(() => sendWeb({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload))
        // The browser has dropped this subscription: forget it.
        .catch((err) => { if (err && (err.statusCode === 404 || err.statusCode === 410)) q.deleteSub.run(sub.endpoint); });
    }
  }

  function loadShop(req, res, next) {
    const shop = q.shopBySlug.get(String(req.params.slug));
    if (!shop) return res.status(404).send(views.message('Shop not found', 'That link does not match any shop.'));
    req.shop = shop;
    next();
  }

  // The signed-in owner, if their account still exists.
  const currentOwner = (req) => {
    const session = auth.ownerSession(req);
    const owner = session ? q.ownerById.get(session.id) : null;
    return owner && owner.session_version === (session.v || 0) ? owner : null;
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

  // With billing on, a shop works only while its subscription is paid.
  // Every new shop also gets a free month first, with no card asked for.
  const subscribed = (shop) => stripe.PAID.has(shop.sub_status);
  const trialLeft = (shop, now = Date.now()) => Math.ceil((shop.created_at + (TRIAL_DAYS + (shop.bonus_days || 0)) * reminders.DAY - now) / reminders.DAY);
  const paid = (shop) => !billingCfg || shop.slug === DEMO_SLUG || subscribed(shop) || trialLeft(shop) > 0;

  function requireStaff(req, res, next) {
    req.actor = actor(req, req.shop);
    if (!req.actor) return res.status(401).json({ error: 'Please sign in again.' });
    if (!paid(req.shop)) return res.status(402).json({ error: 'This shop\'s subscription is not active.' });
    next();
  }

  function requireOwner(req, res, next) {
    if (!ownsShop(req, req.shop)) return res.status(403).send(views.message('Owners only', 'Sign in with the Google account that created this card.'));
    next();
  }

  function createShop({ name, reward, stamps, color, kind, ref }, { ownerId = null, pin = '' } = {}) {
    let slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'shop';
    if (q.shopBySlug.get(slug)) slug += `-${auth.randomId(3).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`;
    const shop = { id: auth.randomId(8), slug };
    q.insertShop.run(shop.id, slug, name, reward, stamps, color.toLowerCase(), pin ? auth.hashPin(pin) : '', Date.now(), ownerId, Object.hasOwn(reminders.KINDS, kind) ? kind : 'other');
    // Another shop sent them: remembered, and rewarded once this shop pays.
    const referrer = ref ? q.shopById.get(String(ref)) : null;
    if (referrer && referrer.slug !== DEMO_SLUG && (!ownerId || referrer.owner_id !== ownerId)) db.prepare('UPDATE shops SET referred_by = ? WHERE id = ?').run(referrer.id, shop.id);
    return shop;
  }

  const homeOptions = (req) => {
    const owner = currentOwner(req);
    return { needsCode: !!signupCode, google: !!googleCfg, price: billingCfg ? stripe.PRICE_TEXT : '', trialDays: TRIAL_DAYS, signedIn: !!owner, ownerEmail: owner ? owner.email || owner.name : '' };
  };

  function throttleForms(req, res, next) {
    if (formLimit.blocked(req.ip)) return res.status(429).send(views.message('Slow down', 'Too many attempts. Try again in a minute.'));
    formLimit.hit(req.ip);
    next();
  }

  // ---- Shop setup ----

  app.get('/', (req, res) => {
    // "?from=shop" is a shop's referral link: remember who sent this visitor.
    const from = req.query.from ? q.shopBySlug.get(String(req.query.from)) : null;
    if (from && from.slug !== DEMO_SLUG) auth.setSealed(req, res, 'ref', { id: from.id }, 30 * reminders.DAY);
    res.send(views.home(homeOptions(req)));
  });
  app.get('/privacy', (req, res) => res.send(views.legal('privacy', baseUrl(req))));
  app.get('/terms', (req, res) => res.send(views.legal('terms', baseUrl(req))));

  app.post('/shops', throttleForms, (req, res) => {
    const b = req.body || {};
    const name = clip(b.name, 40);
    const reward = clip(b.reward, 40);
    const stamps = Number(b.stamps);
    const color = String(b.color || '');
    const pin = String(b.pin || '');
    const kind = Object.hasOwn(reminders.KINDS, b.kind) ? b.kind : 'other';
    const fail = (error) => res.status(400).send(views.home({ error, values: { name, reward, stamps: b.stamps, color, kind }, ...homeOptions(req) }));

    if (signupCode && b.code !== signupCode) return fail('That invite code is not right.');
    if (!name || !reward) return fail('Enter a business name and a reward.');
    if (!Number.isInteger(stamps) || stamps < 3 || stamps > 12) return fail('Visits needed must be between 3 and 12.');
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) return fail('Pick a card colour.');
    const details = { name, reward, stamps, color, kind, ref: auth.readSealed(req, 'ref')?.id || '' };

    if (googleCfg) {
      // With Google sign-in on, the card belongs to an account instead of a PIN.
      const owner = currentOwner(req);
      if (owner) return res.redirect(303, `/s/${createShop(details, { ownerId: owner.id }).slug}`);
      return startGoogle(req, res, details);
    }

    if (!/^\d{4,8}$/.test(pin)) return fail('The staff PIN must be 4 to 8 digits.');
    const shop = q.shopById.get(createShop(details, { pin }).id);
    auth.startSession(req, res, shop);
    res.redirect(303, `/s/${shop.slug}`);
  });

  // ---- Owner accounts (Google sign-in) ----

  const googleRedirect = (req) => `${baseUrl(req)}/auth/google/callback`;
  const signInFailed = (res, why) => res.status(400).send(views.message('Sign-in did not finish', why));

  // Sends the browser to Google. A card being created rides inside the same signed cookie
  // as the sign-in's state, so only this sign-in can finish it.
  function startGoogle(req, res, shop = null) {
    const state = auth.randomId(16);
    auth.setSealed(req, res, 'oauth_state', { state, shop }, 10 * 60 * 1000);
    res.redirect(303, google.authUrl(googleCfg, googleRedirect(req), state));
  }

  app.get('/auth/google', (req, res) => {
    if (!googleCfg) return res.status(404).send(views.message('Not available', 'Google sign-in is not set up on this site yet.'));
    startGoogle(req, res);
  });

  app.get('/auth/google/callback', async (req, res) => {
    if (!googleCfg) return res.status(404).send(views.message('Not available', 'Google sign-in is not set up on this site yet.'));
    const pending = auth.readSealed(req, 'oauth_state');
    auth.clearCookie(req, res, 'oauth_state');
    if (req.query.error) return signInFailed(res, 'Google sign-in was cancelled. Go back and try again.');
    if (!pending || req.query.state !== pending.state || !req.query.code) return signInFailed(res, 'That sign-in link expired. Go back and try again.');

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
      q.insertOwner.run(auth.randomId(12), profile.sub, profile.email, profile.name, Date.now());
      owner = q.ownerBySub.get(profile.sub);
    }
    auth.startOwnerSession(req, res, owner);

    // Finish the card they were making before being sent to Google.
    if (pending.shop) return res.redirect(303, `/s/${createShop(pending.shop, { ownerId: owner.id }).slug}`);
    res.redirect(303, '/dashboard');
  });

  app.get('/dashboard', (req, res) => {
    const owner = currentOwner(req);
    if (!owner) return res.redirect(303, googleCfg ? '/auth/google' : '/');
    const shops = q.shopsByOwner.all(owner.id);
    if (shops.length === 1) return res.redirect(303, `/s/${shops[0].slug}`);
    res.send(views.dashboard({ owner, shops: shops.map((shop) => ({ shop, stats: q.stats.get(shop.id) })) }));
  });

  // Signing out ends this owner's sessions everywhere and drops any staff access held by this browser.
  app.post('/logout', (req, res) => {
    const owner = currentOwner(req);
    if (owner) q.bumpOwnerSession.run(owner.id);
    for (const name of Object.keys(auth.parseCookies(req))) {
      if (name === 'owner' || name.startsWith('member_') || name.startsWith('staff_')) auth.clearCookie(req, res, name);
    }
    res.redirect(303, '/');
  });

  // ---- Client: join and card ----

  const notDemo = (req, res, next) => (req.shop.slug === DEMO_SLUG ? res.status(404).send(views.message('Shop not found', 'That link does not match any shop.')) : next());
  function requireOpen(req, res, next) {
    if (!paid(req.shop)) return res.status(402).send(views.message('Not open yet', `${req.shop.name} is not taking new cards yet.`));
    next();
  }

  app.get('/j/:slug', loadShop, notDemo, requireOpen, (req, res) => res.send(views.join({ shop: req.shop, values: { friend: String(req.query.friend || '').slice(0, 40) } })));

  app.post('/j/:slug', loadShop, notDemo, requireOpen, throttleForms, (req, res) => {
    const name = clip(req.body?.name, 40);
    // Accept digits typed in any script (for example Arabic-Indic), then keep digits only.
    const phone = String(req.body?.phone || '').normalize('NFKD').replace(/\p{Nd}/gu, (d) => String(digitValue(d))).replace(/\D/g, '');
    const friendId = String(req.body?.friend || '').slice(0, 40);
    const fail = (error) => res.status(400).send(views.join({ shop: req.shop, error, values: { name, phone: req.body?.phone, friend: friendId } }));
    if (!name) return fail('Enter your first name.');
    if (phone.length < 7 || phone.length > 15) return fail('Enter a valid mobile number.');

    let card = q.cardByPhone.get(req.shop.id, phone);
    if (card) {
      // A number alone does not open someone's card: this browser must already hold it.
      if (auth.readSealed(req, `card_${req.shop.id}`)?.id !== card.id) {
        return res.status(409).send(views.join({ shop: req.shop, values: { name, phone: req.body?.phone }, error: 'That number already has a card. Ask at the counter and they will text it to you.' }));
      }
    } else {
      card = { id: auth.randomId(16) };
      const now = Date.now();
      q.insertCard.run(card.id, req.shop.id, name, phone, auth.randomId(24), now, now);
      // Brought by a friend: both get a bonus stamp when this card's first visit is stamped.
      const friend = friendId ? q.cardById.get(friendId) : null;
      if (friend && friend.shop_id === req.shop.id) db.prepare('UPDATE cards SET referred_by = ? WHERE id = ?').run(friend.id, card.id);
    }
    rememberCard(req, res, req.shop, card);
    res.redirect(303, `/c/${card.id}`);
  });

  // Marks this browser as holding the card, so its owner can reopen it by number later.
  const CARD_MS = 400 * 24 * 60 * 60 * 1000;
  function rememberCard(req, res, shop, card) {
    auth.setSealed(req, res, `card_${shop.id}`, { id: card.id }, CARD_MS);
  }

  function loadCard(req, res, next) {
    const card = q.cardById.get(String(req.params.id));
    if (!card) return res.status(404).send(views.message('Card not found', 'That link does not match any card.'));
    req.card = card;
    req.shop = q.shopById.get(card.shop_id);
    next();
  }

  app.get('/c/:id', loadCard, async (req, res) => {
    // Opening the card's own link (first time, or re-sent by staff) is what proves it is theirs.
    rememberCard(req, res, req.shop, req.card);
    res.send(views.card({
      shop: req.shop,
      card: req.card,
      qrSvg: await qrSvg(`${baseUrl(req)}/c/${req.card.id}`),
      walletEnabled: !!walletCfg,
      demo: req.shop.slug === DEMO_SLUG,
      pushKey: vapid ? vapid.publicKey : '',
      googleWallet: !!gwCfg,
    }));
  });

  // A client adds their birthday (month and day only) to get a treat that week.
  app.post('/api/cards/:id/birthday', loadCard, (req, res) => {
    const m = Number(req.body?.month), d = Number(req.body?.day);
    if (!Number.isInteger(m) || !Number.isInteger(d) || m < 1 || m > 12 || d < 1 || d > [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]) return res.status(400).json({ error: 'Pick a month and a day.' });
    const birthday = `${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    db.prepare('UPDATE cards SET birthday = ? WHERE id = ?').run(birthday, req.card.id);
    res.json({ birthday });
  });

  // A client turns on notifications for their card in this browser.
  app.post('/api/cards/:id/push', loadCard, (req, res) => {
    const sub = req.body || {};
    const endpoint = String(sub.endpoint || '');
    const p256dh = String(sub.keys?.p256dh || '');
    const key = String(sub.keys?.auth || '');
    if (!vapid || !/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || p256dh.length > 200 || !key || key.length > 100) return res.status(400).json({ error: 'Could not turn on notifications.' });
    if (q.subsForCard.all(req.card.id).length >= 5) return res.status(429).json({ error: 'Too many devices on this card.' });
    q.upsertSub.run(endpoint, req.card.id, p256dh, key, Date.now());
    res.json({ ok: true });
  });

  // ---- Demo: a card anyone can try before signing up ----

  const demoShop = () => {
    let shop = q.shopBySlug.get(DEMO_SLUG);
    if (!shop) {
      q.insertShop.run(auth.randomId(8), DEMO_SLUG, 'Fade Room', 'Free cut', 5, '#0b0b0c', '', Date.now(), null, 'barber');
      shop = q.shopBySlug.get(DEMO_SLUG);
      q.setReminders.run('barber', 0, '', shop.id);
    }
    return shop;
  };

  app.post('/demo', throttleForms, (req, res) => {
    const shop = demoShop();
    const now = Date.now();
    // Old demo cards are cleared out as new ones are made.
    db.prepare('DELETE FROM events WHERE card_id IN (SELECT id FROM cards WHERE shop_id = ? AND created_at < ?)').run(shop.id, now - 7 * reminders.DAY);
    db.prepare('DELETE FROM devices WHERE serial IN (SELECT id FROM cards WHERE shop_id = ? AND created_at < ?)').run(shop.id, now - 7 * reminders.DAY);
    db.prepare('DELETE FROM push_subs WHERE card_id IN (SELECT id FROM cards WHERE shop_id = ? AND created_at < ?)').run(shop.id, now - 7 * reminders.DAY);
    db.prepare('DELETE FROM cards WHERE shop_id = ? AND created_at < ?').run(shop.id, now - 7 * reminders.DAY);
    const card = { id: auth.randomId(16) };
    q.insertCard.run(card.id, shop.id, 'You', `demo${auth.randomId(8)}`, auth.randomId(24), now, now);
    res.redirect(303, `/c/${card.id}`);
  });

  // The demo card stamps itself, so a visitor sees what their clients would see.
  const demoLimit = auth.limiter(40, 60 * 1000);
  app.post('/api/demo/:id/stamp', loadCard, (req, res) => {
    if (req.shop.slug !== DEMO_SLUG) return res.status(404).json({ error: 'Not a demo card.' });
    if (demoLimit.blocked(req.ip)) return res.status(429).json({ error: 'Slow down.' });
    demoLimit.hit(req.ip);
    const card = req.card;
    const change = actions.stamp(req.shop, card) || actions.redeem(req.shop, card);
    const now = Date.now();
    q.setCard.run(change.stamps, change.visits, change.rewards, now, card.id);
    q.setVisit.run(now, card.id);
    Object.assign(card, change, { updated_at: now, last_visit_at: now });
    pushUpdate(walletCfg, q.tokensForCard.all(card.id).map((d) => d.push_token), (t) => q.deleteToken.run(t));
    syncGoogle(req, req.shop, card);
    notify(req, req.shop, card, card.stamps === 0 ? 'Reward claimed. Your card starts again.' : `Stamp added. ${wallet.statusText(req.shop, card)}.`);
    res.json(publicCard(req.shop, card));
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

  // Google Wallet: the pictures it fetches, and the button that saves the card.
  app.get('/c/:id/stamps.png', loadCard, async (req, res) => {
    res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=300' }).send(await wallet.stampsPng(req.shop, req.card.stamps));
  });
  app.get('/c/:id/icon.png', loadCard, async (req, res) => {
    res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' }).send(await wallet.iconPng(req.shop));
  });
  app.get('/c/:id/google', loadCard, (req, res) => {
    if (!gwCfg) return res.status(404).send(views.message('Not available', 'Google Wallet is not set up for this card yet.'));
    db.prepare('UPDATE cards SET gwallet = 1 WHERE id = ?').run(req.card.id);
    res.redirect(303, googleWallet.saveUrl(gwCfg, req.shop, req.card, baseUrl(req)));
  });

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
    if (!paid(req.shop)) {
      if (who.by !== 'owner') return res.status(402).send(views.message('Not switched on', 'Ask the owner to switch this shop on.'));
      return res.send(views.paywall({ shop: req.shop, owner: currentOwner(req), price: stripe.PRICE_TEXT, lapsed: !!req.shop.stripe_sub, trialDays: TRIAL_DAYS, error: req.query.pay === 'failed' ? 'The payment page could not be opened. Try again.' : '' }));
    }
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
      billing: !!billingCfg && !!owner && !!req.shop.stripe_customer,
      report: owner ? report(req.shop) : null,
      cost: stripe.PRICE_TEXT,
      referUrl: `${baseUrl(req)}/?from=${req.shop.slug}`,
      sent: String(req.query.sent || ''),
      trial: billingCfg && owner && !subscribed(req.shop) ? { days: trialLeft(req.shop), price: stripe.PRICE_TEXT } : null,
      remind: { days: reminders.daysFor(req.shop), sample: reminders.kindOf(req.shop).lines[0] },
      shopCount: owner ? q.shopsByOwner.all(owner.id).length : 0,
      hasPin: !!req.shop.pin_hash,
      team,
      actingAs: who.member ? who.name : '',
    }));
  });

  // ---- Billing: one monthly subscription per shop, paid on Stripe's own pages ----

  const billingOff = (res) => res.status(404).send(views.message('Not available', 'Payments are not set up on this site yet.'));
  const applySubscription = (shop, { customer, sub, status }) => {
    q.setBilling.run(customer || shop.stripe_customer || null, sub || shop.stripe_sub || null, status, shop.id);
    // The first time a referred shop pays, the shop that sent it gets a free month.
    if (stripe.PAID.has(status) && shop.referred_by && !shop.ref_rewarded) {
      db.prepare('UPDATE shops SET ref_rewarded = 1 WHERE id = ?').run(shop.id);
      const referrer = q.shopById.get(shop.referred_by);
      if (referrer && subscribed(referrer) && referrer.stripe_customer) {
        Promise.resolve().then(() => stripeApi.addCredit(billingCfg, referrer.stripe_customer)).catch((err) => console.error(err.message));
      } else if (referrer) {
        db.prepare('UPDATE shops SET bonus_days = bonus_days + 30 WHERE id = ?').run(referrer.id);
      }
    }
  };

  app.post('/s/:slug/billing/checkout', loadShop, requireOwner, throttleForms, async (req, res) => {
    if (!billingCfg) return billingOff(res);
    const home = `${baseUrl(req)}/s/${req.shop.slug}`;
    if (subscribed(req.shop)) return res.redirect(303, home);
    try {
      const session = await stripeApi.createCheckout(billingCfg, {
        shop: req.shop,
        email: currentOwner(req).email,
        successUrl: `${home}/billing/done?session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: home,
      });
      res.redirect(303, session.url);
    } catch (err) {
      console.error(err.message);
      res.redirect(303, `/s/${req.shop.slug}?pay=failed`);
    }
  });

  // Stripe sends the owner back here after paying. The session is looked up at Stripe,
  // so the shop switches on at once even if the webhook is a few seconds behind.
  app.get('/s/:slug/billing/done', loadShop, requireOwner, async (req, res) => {
    if (!billingCfg) return billingOff(res);
    try {
      const session = await stripeApi.getCheckout(billingCfg, String(req.query.session_id || ''));
      if (session.client_reference_id === req.shop.id && session.status === 'complete' && session.subscription) {
        applySubscription(req.shop, { customer: session.customer, sub: session.subscription, status: 'active' });
      }
    } catch (err) {
      console.error(err.message);
    }
    res.redirect(303, `/s/${req.shop.slug}`);
  });

  app.post('/s/:slug/billing/portal', loadShop, requireOwner, throttleForms, async (req, res) => {
    if (!billingCfg || !req.shop.stripe_customer) return billingOff(res);
    try {
      const portal = await stripeApi.createPortal(billingCfg, { customer: req.shop.stripe_customer, returnUrl: `${baseUrl(req)}/s/${req.shop.slug}` });
      res.redirect(303, portal.url);
    } catch (err) {
      console.error(err.message);
      res.status(502).send(views.message('Billing page unavailable', 'Please try again.'));
    }
  });

  // Stripe tells us when a subscription starts, renews, fails or ends.
  app.post('/stripe/webhook', (req, res) => {
    const event = billingCfg ? stripeApi.readWebhook(billingCfg, req.body, req.get('stripe-signature')) : null;
    if (!event) return res.sendStatus(400);
    const obj = event.data?.object || {};
    if (event.type === 'checkout.session.completed' && obj.subscription) {
      const shop = q.shopById.get(String(obj.client_reference_id || ''));
      if (shop) applySubscription(shop, { customer: obj.customer, sub: obj.subscription, status: 'active' });
    } else if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
      const shop = q.shopBySub.get(String(obj.id || '')) || q.shopById.get(String(obj.metadata?.shop || ''));
      // An old, replaced subscription ending must not switch off the current one.
      if (shop && (!shop.stripe_sub || shop.stripe_sub === obj.id)) applySubscription(shop, { customer: obj.customer, sub: obj.id, status: String(obj.status || 'canceled') });
    }
    res.sendStatus(200);
  });

  // ---- Reminders: a nudge on the client's Wallet card some days after their last visit ----

  app.post('/s/:slug/reminders', loadShop, requireOwner, (req, res) => {
    const b = req.body || {};
    const kind = Object.hasOwn(reminders.KINDS, b.kind) ? b.kind : req.shop.kind;
    // Switching the kind of business brings that kind's usual gap with it.
    const typed = Number(b.days);
    const days = kind !== req.shop.kind ? null : Number.isInteger(typed) && typed >= 0 && typed <= 365 ? typed : null;
    q.setReminders.run(kind, days, clip(b.text, 80), req.shop.id);
    res.redirect(303, `/s/${req.shop.slug}#reminders`);
  });

  app.post('/s/:slug/grow', loadShop, requireOwner, (req, res) => {
    const b = req.body || {};
    let link = clip(b.review, 300);
    if (link && !/^https:\/\/[^\s"'<>]+$/.test(link)) link = '';
    const price = Number(b.price);
    const day = b.double === '' || b.double == null ? null : Number(b.double);
    let tz = clip(b.tz, 60) || req.shop.tz;
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { tz = req.shop.tz; }
    db.prepare('UPDATE shops SET review_url = ?, avg_price = ?, double_day = ?, tz = ? WHERE id = ?').run(link, Number.isInteger(price) && price > 0 && price < 100000 ? price : null, Number.isInteger(day) && day >= 0 && day <= 6 ? day : null, tz, req.shop.id);
    res.redirect(303, `/s/${req.shop.slug}#grow`);
  });

  // Puts one message on every client's phone. At most once a day per shop.
  const reachable = db.prepare(`SELECT c.* FROM cards c WHERE c.shop_id = ?
    AND (c.gwallet = 1 OR EXISTS (SELECT 1 FROM devices d WHERE d.serial = c.id) OR EXISTS (SELECT 1 FROM push_subs p WHERE p.card_id = c.id))`);
  function sendToCard(req, shop, card, text, now) {
    const body = text === card.reminder ? `${text}\u200b` : text;
    db.prepare('UPDATE cards SET reminder = ?, updated_at = ? WHERE id = ?').run(body, now, card.id);
    pushUpdate(walletCfg, q.tokensForCard.all(card.id).map((d) => d.push_token), (t) => q.deleteToken.run(t));
    notify(req, shop, card, text);
    syncGoogle(req, shop, card, text);
  }
  app.post('/s/:slug/blast', loadShop, requireOwner, (req, res) => {
    const now = Date.now();
    if (!paid(req.shop)) return res.redirect(303, `/s/${req.shop.slug}`);
    if (req.shop.last_blast_at && now - req.shop.last_blast_at < 20 * 60 * 60 * 1000) return res.redirect(303, `/s/${req.shop.slug}?sent=wait#blast`);
    const text = clip(req.body?.text, 80) || 'Open spots today. Come through.';
    const cards = reachable.all(req.shop.id);
    for (const card of cards) sendToCard(req, req.shop, card, text, now);
    db.prepare('UPDATE shops SET last_blast_at = ? WHERE id = ?').run(now, req.shop.id);
    res.redirect(303, `/s/${req.shop.slug}?sent=${cards.length}#blast`);
  });

  // A client gone about two months gets a stronger nudge: a bonus stamp if they come this week.
  const lapsed = db.prepare(`SELECT c.* FROM cards c WHERE c.last_visit_at IS NOT NULL AND c.last_visit_at < ?
    AND (c.winback_at IS NULL OR c.winback_at < c.last_visit_at)
    AND (c.gwallet = 1 OR EXISTS (SELECT 1 FROM devices d WHERE d.serial = c.id) OR EXISTS (SELECT 1 FROM push_subs p WHERE p.card_id = c.id)) LIMIT 2000`);
  function sendWinbacks(now = Date.now()) {
    let sent = 0;
    for (const card of lapsed.all(now - reminders.WINBACK_DAYS * reminders.DAY)) {
      const shop = q.shopById.get(card.shop_id);
      if (!reminders.daysFor(shop) || !paid(shop)) continue;
      db.prepare('UPDATE cards SET winback_at = ? WHERE id = ?').run(now, card.id);
      sendToCard(null, shop, card, reminders.WINBACK_TEXT, now);
      sent++;
    }
    return sent;
  }

  // On a client's birthday, after 9 in the morning where the shop is: a message, and a bonus stamp if they come that week.
  const withBirthday = db.prepare(`SELECT c.* FROM cards c WHERE c.birthday IS NOT NULL AND (c.bday_at IS NULL OR c.bday_at < ?)
    AND (c.gwallet = 1 OR EXISTS (SELECT 1 FROM devices d WHERE d.serial = c.id) OR EXISTS (SELECT 1 FROM push_subs p WHERE p.card_id = c.id)) LIMIT 5000`);
  function sendBirthdays(now = Date.now()) {
    let sent = 0;
    const shops = new Map();
    for (const card of withBirthday.all(now - 300 * reminders.DAY)) {
      if (!shops.has(card.shop_id)) shops.set(card.shop_id, q.shopById.get(card.shop_id));
      const shop = shops.get(card.shop_id);
      const local = localNow(shop, now);
      if (local.md !== card.birthday || local.hour < 9 || !paid(shop)) continue;
      db.prepare('UPDATE cards SET bday_at = ? WHERE id = ?').run(now, card.id);
      sendToCard(null, shop, card, `Happy birthday from ${shop.name}. Come in this week for a bonus stamp.`, now);
      sent++;
    }
    return sent;
  }

  // Regulars and clients slipping away, for the owner's Clients tab.
  app.get('/api/s/:slug/insights', loadShop, requireStaff, (req, res) => {
    const now = Date.now();
    const gap = (reminders.daysFor(req.shop) || 30) * 1.5 * reminders.DAY;
    const can = `(c.gwallet = 1 OR EXISTS (SELECT 1 FROM devices d WHERE d.serial = c.id) OR EXISTS (SELECT 1 FROM push_subs p WHERE p.card_id = c.id)) AS reachable`;
    const top = db.prepare(`SELECT c.id, c.name, c.phone, c.visits, c.last_visit_at AS last FROM cards c WHERE c.shop_id = ? AND c.visits > 0 ORDER BY c.visits DESC, c.last_visit_at DESC LIMIT 10`).all(req.shop.id);
    const slipping = db.prepare(`SELECT c.id, c.name, c.phone, c.visits, c.last_visit_at AS last, c.nudged_at AS nudged, ${can} FROM cards c
      WHERE c.shop_id = ? AND c.visits >= 2 AND c.last_visit_at < ? ORDER BY c.visits DESC LIMIT 10`).all(req.shop.id, now - gap)
      .map((c) => ({ ...c, reachable: !!c.reachable, nudged: !!c.nudged && now - c.nudged < 14 * reminders.DAY }));
    res.json({ top, slipping, price: reminders.priceFor(req.shop) });
  });

  // One "we miss you" message to one client, at most every two weeks.
  app.post('/api/s/:slug/nudge', loadShop, requireStaff, (req, res) => {
    const card = cardFromBody(req);
    const now = Date.now();
    if (!card) return res.status(404).json({ error: 'Client not found.' });
    if (card.nudged_at && now - card.nudged_at < 14 * reminders.DAY) return res.status(429).json({ error: 'Already nudged in the last two weeks.' });
    if (!reachable.all(req.shop.id).some((c) => c.id === card.id)) return res.status(409).json({ error: 'This client has not turned on notifications.' });
    db.prepare('UPDATE cards SET nudged_at = ?, reminded_at = ? WHERE id = ?').run(now, now, card.id);
    sendToCard(req, req.shop, card, `We miss you at ${req.shop.name}. Come see us this week.`, now);
    res.json({ ok: true });
  });

  // The last 30 days in money: visits that followed a reminder, at the shop's usual price.
  const report = (shop, now = Date.now()) => {
    const from = now - 30 * reminders.DAY;
    const back = db.prepare("SELECT COUNT(DISTINCT e.card_id) AS n FROM events e JOIN cards c ON c.id = e.card_id WHERE c.shop_id = ? AND e.type = 'return' AND e.at > ?").get(shop.id, from).n;
    const visits = db.prepare("SELECT COUNT(*) AS n FROM events e JOIN cards c ON c.id = e.card_id WHERE c.shop_id = ? AND e.type = 'stamp' AND e.at > ?").get(shop.id, from).n;
    return { back, visits, money: back * reminders.priceFor(shop), price: reminders.priceFor(shop) };
  };

  // Finds every card that is due and updates its pass, which is what alerts the phone.
  function sendReminders(now = Date.now()) {
    if (!walletCfg && !vapid && !gwCfg) return 0;
    const shops = new Map();
    let sent = 0;
    for (const card of q.remindable.all()) {
      if (!shops.has(card.shop_id)) shops.set(card.shop_id, q.shopById.get(card.shop_id));
      const shop = shops.get(card.shop_id);
      const days = reminders.daysFor(shop);
      if (!days || !paid(shop) || card.last_visit_at + days * reminders.DAY > now) continue;
      const text = reminders.nextText(shop, card);
      q.setReminder.run(text, now, now, card.id);
      notify(null, shop, card, text.replace(/\u200b/g, ''));
      syncGoogle(null, shop, card, text.replace(/\u200b/g, ''));
      pushUpdate(walletCfg, q.tokensForCard.all(card.id).map((d) => d.push_token), (t) => q.deleteToken.run(t));
      sent++;
    }
    return sent;
  }

  // ---- Team: each person gets their own link, and the owner can remove it ----

  app.post('/s/:slug/team', loadShop, requireOwner, (req, res) => {
    const name = clip(req.body?.name, 30);
    if (name && q.membersByShop.all(req.shop.id).length < 50) {
      q.insertMember.run(auth.randomId(8), req.shop.id, name, auth.randomId(24), Date.now());
    }
    res.redirect(303, `/s/${req.shop.slug}#team`);
  });

  app.post('/s/:slug/team/:id/remove', loadShop, requireOwner, (req, res) => {
    q.removeMember.run(Date.now(), String(req.params.id), req.shop.id);
    res.redirect(303, `/s/${req.shop.slug}#team`);
  });

  // A team member opens their personal link and confirms. Signing in takes the button press,
  // so link previews and other sites cannot do it for them.
  const memberFromLink = (req) => {
    const member = q.memberByToken.get(String(req.params.token));
    const shop = member ? q.shopById.get(member.shop_id) : null;
    return shop ? { member, shop } : null;
  };
  const linkGone = (res) => res.status(404).send(views.message('Link not active', 'Ask the owner for a new link.'));

  app.get('/t/:token', (req, res) => {
    const found = memberFromLink(req);
    if (!found) return linkGone(res);
    if (currentMember(req, found.shop)?.id === found.member.id) return res.redirect(303, `/s/${found.shop.slug}`);
    res.send(views.teamLink({ shop: found.shop, member: found.member, token: String(req.params.token) }));
  });

  app.post('/t/:token', (req, res) => {
    const found = memberFromLink(req);
    if (!found) return linkGone(res);
    auth.setSealed(req, res, `member_${found.shop.id}`, { id: found.member.id }, MEMBER_MS);
    res.redirect(303, `/s/${found.shop.slug}`);
  });

  app.post('/s/:slug/login', loadShop, (req, res) => {
    const key = `${req.shop.id}:${req.ip}`;
    if (pinLimit.blocked(key) || shopPinLimit.blocked(req.shop.id)) {
      return res.status(429).send(views.staffLogin({ ...loginOptions(req.shop), error: 'Too many wrong PINs. Try again in 15 minutes.' }));
    }
    if (!auth.checkPin(req.body?.pin || '', req.shop.pin_hash)) {
      pinLimit.hit(key);
      shopPinLimit.hit(req.shop.id);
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

  // The shop kit: a counter sign, mirror stickers and an Instagram story image, all with the shop's own QR code.
  app.get('/s/:slug/kit', loadShop, requireStaff, (req, res) => {
    const joinUrl = `${baseUrl(req)}/j/${req.shop.slug}`;
    res.send(views.kit({ shop: req.shop, joinUrl, text: wallet.textColor(req.shop.color) }));
  });
  app.get('/s/:slug/stickers', loadShop, requireStaff, async (req, res) => {
    const joinUrl = `${baseUrl(req)}/j/${req.shop.slug}`;
    res.send(views.stickers({ shop: req.shop, qrSvg: await qrSvg(joinUrl), text: wallet.textColor(req.shop.color) }));
  });
  app.get('/s/:slug/qr.png', loadShop, async (req, res) => {
    res.type('png').send(await QRCode.toBuffer(`${baseUrl(req)}/j/${req.shop.slug}`, { margin: 1, width: 720, errorCorrectionLevel: 'M' }));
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

  // The date, weekday and hour where the shop is.
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function localNow(shop, now) {
    let parts;
    const read = (timeZone) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(now)).map((p) => [p.type, p.value]));
    try { parts = read(shop.tz); } catch { parts = read('America/New_York'); }
    return { md: `${parts.month}-${parts.day}`, dow: DAYS.indexOf(parts.weekday), hour: Number(parts.hour) };
  }

  // What a stamp can bring with it: a count for the money report, and bonus stamps.
  function stampExtras(req, shop, card, change, now) {
    const notes = [];
    const cap = (n) => Math.min(shop.stamps_required, n);
    const since = card.last_visit_at || 0;
    // Came in within two weeks of a reminder: that visit counts as brought back.
    if (card.reminded_at && card.reminded_at > since && now - card.reminded_at <= 14 * reminders.DAY) q.logEvent.run(card.id, 'return', now, req.actor.by);
    if (card.winback_at && card.winback_at > since && now - card.winback_at <= 7 * reminders.DAY) {
      q.logEvent.run(card.id, 'return', now, req.actor.by);
      change.stamps = cap(change.stamps + 1);
      notes.push('Welcome-back bonus stamp added');
    }
    if (Number.isInteger(shop.double_day) && localNow(shop, now).dow === shop.double_day) {
      change.stamps = cap(change.stamps + 1);
      notes.push('Double stamp day');
    }
    if (card.bday_at && card.bday_at > since && now - card.bday_at <= 7 * reminders.DAY) {
      change.stamps = cap(change.stamps + 1);
      notes.push('Birthday bonus stamp added');
    }
    if (card.referred_by && !card.friend_done) {
      db.prepare('UPDATE cards SET friend_done = 1 WHERE id = ?').run(card.id);
      change.stamps = cap(change.stamps + 1);
      const friend = q.cardById.get(card.referred_by);
      if (friend && friend.shop_id === shop.id) {
        const stamps = cap(friend.stamps + 1);
        q.setCard.run(stamps, friend.visits, friend.rewards, now, friend.id);
        Object.assign(friend, { stamps, updated_at: now });
        pushUpdate(walletCfg, q.tokensForCard.all(friend.id).map((d) => d.push_token), (t) => q.deleteToken.run(t));
        syncGoogle(req, shop, friend);
        notify(req, shop, friend, `${card.name} came in. You got a bonus stamp.`);
        notes.push(`Friend bonus: a stamp for ${card.name} and one for ${friend.name}`);
      }
    }
    return notes.join('. ');
  }

  app.post('/api/s/:slug/:action', loadShop, requireStaff, (req, res, next) => {
    const action = Object.hasOwn(actions, req.params.action) ? actions[req.params.action] : null;
    if (!action) return next();
    const card = cardFromBody(req);
    if (!card) return res.status(404).json({ error: 'That is not a card for this shop.' });

    const change = action(req.shop, card);
    let bonus = '';
    if (change) {
      const now = Date.now();
      if (req.params.action === 'stamp') bonus = stampExtras(req, req.shop, card, change, now);
      q.setCard.run(change.stamps, change.visits, change.rewards, now, card.id);
      q.logEvent.run(card.id, req.params.action, now, req.actor.by);
      if (req.params.action === 'stamp') q.setVisit.run(now, card.id);
      Object.assign(card, change, { updated_at: now });
      pushUpdate(walletCfg, q.tokensForCard.all(card.id).map((d) => d.push_token), (t) => q.deleteToken.run(t));
      syncGoogle(req, req.shop, card);
      if (req.params.action === 'stamp') notify(req, req.shop, card, `Stamp added. ${wallet.statusText(req.shop, card)}.`);
      if (req.params.action === 'redeem') notify(req, req.shop, card, 'Reward claimed. Your card starts again.');
    }
    res.json({ changed: !!change, bonus, card: publicCard(req.shop, card), stats: q.stats.get(req.shop.id) });
  });

  // ---- Apple Wallet web service (called by iPhones, not people) ----

  function walletAuth(req, res, next) {
    const card = q.cardById.get(String(req.params.serial));
    const token = (req.get('authorization') || '').replace(/^ApplePass\s+/i, '');
    if (!walletCfg || req.params.passType !== walletCfg.passTypeId || !card || !auth.sameMac(token, card.auth_token)) {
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
    if (!walletCfg || req.params.passType !== walletCfg.passTypeId) return res.sendStatus(404);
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
    if (!walletCfg) return res.sendStatus(404);
    const logs = Array.isArray(req.body?.logs) ? req.body.logs : [];
    for (const line of logs.slice(0, 20)) console.warn('Wallet log:', String(line).replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 500));
    res.sendStatus(200);
  });

  app.use((req, res) => res.status(404).send(views.message('Page not found', 'That page does not exist.')));
  app.use((err, req, res, next) => {
    // Bad input from the browser (broken encoding, invalid JSON, oversized body) is a 4xx, not our failure.
    const status = err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) console.error(err);
    const text = status === 500 ? 'Please try again.' : 'That request could not be read.';
    if (req.path.startsWith('/api/')) return res.status(status).json({ error: text });
    res.status(status).send(views.message(status === 500 ? 'Something went wrong' : 'Bad request', text));
  });

  app.locals.db = db;
  app.locals.sendReminders = sendReminders;
  app.locals.sendWinbacks = sendWinbacks;
  app.locals.sendBirthdays = sendBirthdays;
  app.locals.walletEnabled = !!walletCfg;
  app.locals.googleEnabled = !!googleCfg;
  app.locals.billingEnabled = !!billingCfg;
  return app;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const app = createApp();
  // Reminders go out at about the time of day the client last came in.
  setInterval(() => { try { app.locals.sendReminders(); app.locals.sendWinbacks(); app.locals.sendBirthdays(); } catch (err) { console.error(err); } }, 10 * 60 * 1000).unref();
  app.listen(port, () => {
    console.log(`Stampcard running on http://localhost:${port}`);
    console.log(app.locals.googleEnabled ? 'Google sign-in: on' : 'Google sign-in: not configured (shops use a staff PIN), see README');
    console.log(app.locals.walletEnabled ? 'Apple Wallet: connected' : 'Apple Wallet: not configured (web cards only), see README');
    console.log(app.locals.billingEnabled ? 'Payments: on' : 'Payments: not configured (shops are free), see README');
  });
}

module.exports = { createApp };
