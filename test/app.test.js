const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createApp } = require('../server');

function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
  });
}

const form = (data) => ({
  method: 'POST',
  redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(data),
});

async function setupShop(url, stamps = 3) {
  const res = await fetch(`${url}/shops`, form({ name: 'Fade Factory', reward: 'Free haircut', stamps, color: '#111827', pin: '4321' }));
  assert.strictEqual(res.status, 303);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const slug = res.headers.get('location').split('/').pop();
  const joined = await fetch(`${url}/j/${slug}`, form({ name: 'Marcus', phone: '(305) 555-0101' }));
  assert.strictEqual(joined.status, 303);
  const cardId = joined.headers.get('location').split('/').pop();
  const cardCookie = joined.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const act = async (action, card = cardId, withCookie = true) => {
    const r = await fetch(`${url}/api/s/${slug}/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(withCookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify({ card }),
    });
    return { status: r.status, body: await r.json() };
  };
  return { slug, cookie, cardId, cardCookie, act };
}

test('stamp, fill, redeem and undo', async (t) => {
  const { server, url } = await listen(createApp({ dbFile: ':memory:', env: {} }));
  t.after(() => server.close());
  const { slug, cardId, cardCookie, act, cookie } = await setupShop(url);

  assert.strictEqual((await act('stamp', cardId, false)).status, 401, 'staff session required');
  assert.strictEqual((await act('stamp', 'nope')).status, 404);

  assert.strictEqual((await act('stamp')).body.card.stamps, 1);
  // The scanner sends the full URL from the QR code.
  assert.strictEqual((await act('stamp', `${url}/c/${cardId}`)).body.card.stamps, 2);
  assert.strictEqual((await act('unstamp')).body.card.stamps, 1);
  await act('stamp');
  const full = await act('stamp');
  assert.strictEqual(full.body.card.full, true);
  const extra = await act('stamp');
  assert.strictEqual(extra.body.changed, false, 'a full card takes no more stamps');
  assert.strictEqual(extra.body.card.stamps, 3);

  const redeemed = await act('redeem');
  assert.deepStrictEqual([redeemed.body.card.stamps, redeemed.body.card.rewards], [0, 1]);
  assert.strictEqual((await act('redeem')).body.changed, false);

  const pub = await (await fetch(`${url}/api/cards/${cardId}`)).json();
  assert.strictEqual(pub.visits, 3);
  assert.strictEqual(pub.phone, undefined, 'phone number is not exposed');

  // A number alone does not open the card: only the browser that holds it gets it back.
  const rejoin = (cookies) => fetch(`${url}/j/${slug}`, { ...form({ name: 'Marcus', phone: '305-555-0101' }), headers: { ...form({}).headers, Cookie: cookies } });
  const stranger = await rejoin('');
  assert.strictEqual(stranger.status, 409);
  assert.strictEqual(stranger.headers.get('location'), null);
  const again = await rejoin(cardCookie);
  assert.strictEqual(again.headers.get('location'), `/c/${cardId}`);
  // Opening the card's own link (as when staff re-send it) lets a new phone hold it too.
  const reopened = await fetch(`${url}/c/${cardId}`);
  const newPhone = reopened.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  assert.strictEqual((await rejoin(newPhone)).headers.get('location'), `/c/${cardId}`);

  const clients = await (await fetch(`${url}/api/s/${slug}/clients?q=marc`, { headers: { Cookie: cookie } })).json();
  assert.strictEqual(clients.clients.length, 1);
  assert.strictEqual((await fetch(`${url}/api/s/${slug}/clients`)).status, 401);

  for (const page of [`/`, `/j/${slug}`, `/c/${cardId}`, `/s/${slug}/poster`]) {
    assert.strictEqual((await fetch(url + page)).status, 200, page);
  }
  assert.strictEqual((await fetch(`${url}/c/${cardId}/pass.pkpass`)).status, 404, 'no pass without certificates');
});

test('staff PIN login', async (t) => {
  const { server, url } = await listen(createApp({ dbFile: ':memory:', env: {} }));
  t.after(() => server.close());
  const { slug } = await setupShop(url);
  assert.strictEqual((await fetch(`${url}/s/${slug}/login`, form({ pin: '0000' }))).status, 401);
  const ok = await fetch(`${url}/s/${slug}/login`, form({ pin: '4321' }));
  assert.strictEqual(ok.status, 303);
  for (let i = 0; i < 5; i++) await fetch(`${url}/s/${slug}/login`, form({ pin: '0000' }));
  assert.strictEqual((await fetch(`${url}/s/${slug}/login`, form({ pin: '4321' }))).status, 429, 'locks after repeated wrong PINs');
});

test('page output escapes shop names', async (t) => {
  const { server, url } = await listen(createApp({ dbFile: ':memory:', env: {} }));
  t.after(() => server.close());
  const res = await fetch(`${url}/shops`, form({ name: '<script>alert(1)</script>', reward: 'Free', stamps: 5, color: '#ffffff', pin: '1234' }));
  const slug = res.headers.get('location').split('/').pop();
  const html = await (await fetch(`${url}/j/${slug}`)).text();
  assert.ok(!html.includes('<script>alert(1)'));
});

test('signed pass and Wallet web service', async (t) => {
  // Self-signed stand-ins for Apple's certificates: enough to prove the pass is built and signed.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pass-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=test'], { stdio: 'ignore' });
  } catch {
    return t.skip('openssl not available');
  }
  const env = { PASS_TYPE_ID: 'pass.com.example.loyalty', APPLE_TEAM_ID: 'ABCDE12345', PASS_CERT: cert, PASS_KEY: key, WWDR_CERT: cert, BASE_URL: 'https://cards.example.com' };
  const pushes = [];
  const app = createApp({ dbFile: ':memory:', env, pushUpdate: (cfg, tokens) => pushes.push(tokens) });
  const { server, url } = await listen(app);
  t.after(() => server.close());
  const { cardId, act } = await setupShop(url);

  const res = await fetch(`${url}/c/${cardId}/pass.pkpass`);
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.headers.get('content-type'), 'application/vnd.apple.pkpass');
  const buf = Buffer.from(await res.arrayBuffer());
  assert.strictEqual(buf.subarray(0, 2).toString(), 'PK', 'pass is a zip archive');
  for (const name of ['pass.json', 'manifest.json', 'signature', 'icon.png', 'strip@2x.png']) {
    assert.ok(buf.includes(name), `pass contains ${name}`);
  }

  const token = app.locals.db.prepare('SELECT auth_token FROM cards WHERE id = ?').get(cardId).auth_token;
  const reg = `${url}/wallet/v1/devices/device1/registrations/${env.PASS_TYPE_ID}/${cardId}`;
  const register = (authz) => fetch(reg, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: authz },
    body: JSON.stringify({ pushToken: 'ab'.repeat(32) }),
  });
  assert.strictEqual((await register('ApplePass wrong')).status, 401);
  assert.strictEqual((await register(`ApplePass ${token}`)).status, 201);
  assert.strictEqual((await register(`ApplePass ${token}`)).status, 200);

  const listUrl = `${url}/wallet/v1/devices/device1/registrations/${env.PASS_TYPE_ID}`;
  const listed = await (await fetch(listUrl)).json();
  assert.deepStrictEqual(listed.serialNumbers, [cardId]);
  assert.strictEqual((await fetch(`${listUrl}?passesUpdatedSince=${listed.lastUpdated}`)).status, 204);

  const passUrl = `${url}/wallet/v1/passes/${env.PASS_TYPE_ID}/${cardId}`;
  const latest = await fetch(passUrl, { headers: { Authorization: `ApplePass ${token}` } });
  assert.strictEqual(latest.status, 200);
  const unchanged = await fetch(passUrl, { headers: { Authorization: `ApplePass ${token}`, 'If-Modified-Since': latest.headers.get('last-modified') } });
  assert.strictEqual(unchanged.status, 304);
  assert.strictEqual((await fetch(passUrl)).status, 401);

  // Reminders: one per visit, once the usual gap has passed, with wording that changes each time.
  const DAY = 24 * 60 * 60 * 1000;
  const reminder = () => app.locals.db.prepare('SELECT reminder FROM cards WHERE id = ?').get(cardId).reminder;
  assert.strictEqual(app.locals.sendReminders(Date.now() + 400 * DAY), 0, 'no visit yet, nothing to remind about');
  await act('stamp');
  pushes.length = 0;
  assert.strictEqual(app.locals.sendReminders(Date.now() + 29 * DAY), 0, 'not due yet');
  assert.strictEqual(app.locals.sendReminders(Date.now() + 31 * DAY), 1);
  assert.deepStrictEqual(pushes, [['ab'.repeat(32)]]);
  const first = reminder();
  assert.strictEqual(first, 'Been a while. Come see us.');
  assert.strictEqual(app.locals.sendReminders(Date.now() + 90 * DAY), 0, 'one reminder per visit');
  // The test's reminders are dated in the future; put them in the past so later visits come after them.
  const rewind = () => app.locals.db.prepare('UPDATE cards SET reminded_at = 1').run();
  rewind();
  await act('stamp');
  assert.strictEqual(app.locals.sendReminders(Date.now() + 31 * DAY), 1);
  assert.notStrictEqual(reminder(), first);
  rewind();
  await act('stamp');
  assert.strictEqual(app.locals.sendReminders(Date.now() + 31 * DAY), 1);
  assert.strictEqual(reminder(), 'Your Free haircut is waiting.', 'a full card is reminded of its reward');

  assert.strictEqual((await fetch(reg, { method: 'DELETE', headers: { Authorization: `ApplePass ${token}` } })).status, 200);
  assert.strictEqual((await fetch(listUrl)).status, 204);
});

test('Google sign-in: create a card, own it, and set a staff PIN', async (t) => {
  // Stands in for Google: the "code" decides who signed in.
  const googleExchange = async (cfg, code) => ({ sub: `sub-${code}`, email: `${code}@example.com`, name: code });
  const env = { GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret' };
  const { server, url } = await listen(createApp({ dbFile: ':memory:', env, googleExchange }));
  t.after(() => server.close());

  const cookiesOf = (res) => res.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) => !c.endsWith('='));
  const get = (path, cookies = []) => fetch(`${url}${path}`, { redirect: 'manual', headers: { Cookie: cookies.join('; ') } });
  const signIn = async (code, cookies = [], start = null) => {
    start = start || await get('/auth/google', cookies);
    assert.strictEqual(start.status, 303);
    const to = new URL(start.headers.get('location'));
    assert.strictEqual(to.origin, 'https://accounts.google.com');
    assert.strictEqual(to.searchParams.get('redirect_uri'), `${url}/auth/google/callback`);
    const back = await get(`/auth/google/callback?code=${code}&state=${to.searchParams.get('state')}`, [...cookies, ...cookiesOf(start)]);
    return { res: back, owner: cookiesOf(back).find((c) => c.startsWith('owner=')) };
  };

  assert.match(await (await get('/')).text(), /Continue with Google/);
  assert.doesNotMatch(await (await get('/')).text(), /name="pin"/);

  // No PIN is asked for: the form sends you to Google, then the card is made.
  const made = await fetch(`${url}/shops`, form({ name: 'Fade Room', reward: 'Free cut', stamps: 5, color: '#0b0b0c' }));
  assert.strictEqual(made.status, 303);
  const alice = await signIn('alice', [], made);
  assert.strictEqual(alice.res.status, 303);
  assert.strictEqual(alice.res.headers.get('location'), '/s/fade-room');
  assert.ok(alice.owner);

  // The owner gets the dashboard and the API; a stranger and another owner do not.
  assert.match(await (await get('/s/fade-room', [alice.owner])).text(), /Your team/);
  assert.strictEqual((await get('/api/s/fade-room/clients', [alice.owner])).status, 200);
  assert.strictEqual((await get('/api/s/fade-room/clients')).status, 401);
  const bob = await signIn('bob');
  assert.strictEqual(bob.res.headers.get('location'), '/dashboard');
  // A new account with no card gets a page that says so, not a bounce back to the home page.
  const empty = await get('/dashboard', [bob.owner]);
  assert.strictEqual(empty.status, 200);
  assert.match(await empty.text(), /No card yet/);
  assert.strictEqual((await get('/api/s/fade-room/clients', [bob.owner])).status, 401);
  assert.strictEqual((await fetch(`${url}/s/fade-room/pin`, { ...form({ pin: '2468' }), headers: { ...form({}).headers, Cookie: bob.owner } })).status, 403);

  // Signing in again later lands on the same card; a forged state is refused.
  assert.strictEqual((await signIn('alice')).res.headers.get('location'), '/dashboard');
  assert.strictEqual((await get('/dashboard', [alice.owner])).headers.get('location'), '/s/fade-room');
  assert.strictEqual((await get('/auth/google/callback?code=alice&state=forged')).status, 400);

  // Team: each person gets their own link; stamps are counted per person; removal is immediate.
  const ownerPost = (path, data) => fetch(`${url}${path}`, { ...form(data), headers: { ...form({}).headers, Cookie: alice.owner } });
  assert.strictEqual((await ownerPost('/s/fade-room/team', { name: 'Marcus' })).status, 303);
  assert.strictEqual((await fetch(`${url}/s/fade-room/team`, { ...form({ name: 'Eve' }), headers: { ...form({}).headers, Cookie: bob.owner } })).status, 403);
  const page = await (await get('/s/fade-room', [alice.owner])).text();
  const link = new URL(page.match(/data-url="([^"]+\/t\/[^"]+)"/)[1]);
  const memberId = page.match(/team\/([^/]+)\/remove/)[1];
  // Opening the link only shows a confirm page; pressing the button signs in.
  const landing = await get(link.pathname);
  assert.strictEqual(landing.status, 200);
  assert.deepStrictEqual(cookiesOf(landing), []);
  const opened = await fetch(`${url}${link.pathname}`, form({}));
  assert.strictEqual(opened.headers.get('location'), '/s/fade-room');
  const marcus = cookiesOf(opened);
  const staffPage = await (await get('/s/fade-room', marcus)).text();
  assert.match(staffPage, /Stamping as Marcus/);
  assert.doesNotMatch(staffPage, /Your team/);
  assert.strictEqual((await fetch(`${url}/s/fade-room/team`, { ...form({ name: 'Eve' }), headers: { ...form({}).headers, Cookie: marcus.join('; ') } })).status, 403);
  const joined = await fetch(`${url}/j/fade-room`, form({ name: 'Dana', phone: '305 555 0199' }));
  const card = joined.headers.get('location').split('/').pop();
  const stamp = await fetch(`${url}/api/s/fade-room/stamp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: marcus.join('; ') }, body: JSON.stringify({ card }) });
  assert.strictEqual(stamp.status, 200);
  assert.match(await (await get('/s/fade-room', [alice.owner])).text(), /Marcus<small>1 stamp</);
  // An undone stamp does not count, and unknown or built-in action names are a clean 404.
  const memberApi = (action) => fetch(`${url}/api/s/fade-room/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: marcus.join('; ') }, body: JSON.stringify({ card }) });
  assert.strictEqual((await memberApi('unstamp')).status, 200);
  assert.match(await (await get('/s/fade-room', [alice.owner])).text(), /Marcus<small>0 stamps</);
  assert.strictEqual((await memberApi('constructor')).status, 404);
  assert.strictEqual((await ownerPost(`/s/fade-room/team/${memberId}/remove`, {})).status, 303);
  assert.strictEqual((await get('/api/s/fade-room/clients', marcus)).status, 401);
  assert.strictEqual((await get(link.pathname)).status, 404);

  // The shared PIN still works for shops that set one, and turning it off signs PIN users out.
  assert.strictEqual((await fetch(`${url}/s/fade-room/login`, form({ pin: '2468' }))).status, 401);
  const setPin = await fetch(`${url}/s/fade-room/pin`, { ...form({ pin: '2468' }), headers: { ...form({}).headers, Cookie: alice.owner } });
  assert.strictEqual(setPin.status, 303);
  const pinLogin = await fetch(`${url}/s/fade-room/login`, form({ pin: '2468' }));
  assert.strictEqual(pinLogin.status, 303);
  const pinCookie = cookiesOf(pinLogin);
  assert.strictEqual((await get('/api/s/fade-room/clients', pinCookie)).status, 200);
  assert.strictEqual((await ownerPost('/s/fade-room/pin', { pin: '' })).status, 303);
  assert.strictEqual((await get('/api/s/fade-room/clients', pinCookie)).status, 401);

  // Hardening: an abandoned sign-up does not create a card on a later plain sign-in,
  // posts from other sites are refused, a mangled cookie is ignored, and sign-out ends the session.
  const abandoned = await fetch(`${url}/shops`, form({ name: 'Typo Shpo', reward: 'x', stamps: 5, color: '#0b0b0c' }));
  const later = await signIn('carol', cookiesOf(abandoned));
  assert.strictEqual(later.res.headers.get('location'), '/dashboard');
  assert.strictEqual((await get('/s/typo-shpo')).status, 404);
  const foreign = await fetch(`${url}/logout`, { ...form({}), headers: { ...form({}).headers, Origin: 'https://evil.example', Cookie: alice.owner } });
  assert.strictEqual(foreign.status, 403);
  assert.strictEqual((await get('/', ['owner=abc.' + 'é'.repeat(43)])).status, 200);
  const home = await get('/');
  assert.match(home.headers.get('content-security-policy'), /script-src 'self'/);
  assert.strictEqual(home.headers.get('cache-control'), 'no-store');
  assert.strictEqual((await fetch(`${url}/logout`, { ...form({}), headers: { ...form({}).headers, Cookie: alice.owner } })).status, 303);
  assert.strictEqual((await get('/api/s/fade-room/clients', [alice.owner])).status, 401);
});

test('paywall: a shop works only while its subscription is paid', async (t) => {
  const crypto = require('node:crypto');
  const realStripe = require('../src/stripe');
  const googleExchange = async (cfg, code) => ({ sub: `sub-${code}`, email: `${code}@example.com`, name: code });
  const env = { GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_x' };
  // Stands in for Stripe's API; webhook checking is the real code.
  const sessions = {};
  const stripeApi = {
    ...realStripe,
    createCheckout: async (cfg, { shop, successUrl }) => {
      sessions.cs_1 = { client_reference_id: shop.id, status: 'complete', subscription: 'sub_1', customer: 'cus_1' };
      return { url: `https://checkout.stripe.com/pay/cs_1#${successUrl}` };
    },
    getCheckout: async (cfg, id) => { if (!sessions[id]) throw new Error('no such session'); return sessions[id]; },
    createPortal: async () => ({ url: 'https://billing.stripe.com/p/session' }),
  };
  const app = createApp({ dbFile: ':memory:', env, googleExchange, stripeApi });
  const { server, url } = await listen(app);
  t.after(() => server.close());

  const cookiesOf = (res) => res.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) => !c.endsWith('='));
  const get = (path, cookies = []) => fetch(`${url}${path}`, { redirect: 'manual', headers: { Cookie: cookies.join('; ') } });
  const post = (path, cookies = [], data = {}) => fetch(`${url}${path}`, { ...form(data), headers: { ...form(data).headers, Cookie: cookies.join('; ') } });
  const signIn = async (code, start) => {
    const to = new URL(start.headers.get('location'));
    const back = await get(`/auth/google/callback?code=${code}&state=${to.searchParams.get('state')}`, cookiesOf(start));
    return cookiesOf(back).find((c) => c.startsWith('owner='));
  };
  const hook = (event, secret = 'whsec_x') => {
    const body = JSON.stringify(event);
    const ts = Math.floor(Date.now() / 1000);
    const sig = crypto.createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
    return fetch(`${url}/stripe/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': `t=${ts},v1=${sig}` }, body });
  };

  assert.match(await (await get('/')).text(), /\$9\.99 a month/);
  const made = await fetch(`${url}/shops`, form({ name: 'Fade Room', reward: 'Free cut', stamps: 5, color: '#0b0b0c' }));
  const alice = await signIn('alice', made);
  const mallory = await signIn('mallory', await get('/auth/google'));

  // A new shop is free for 30 days with no card, and says how long is left.
  assert.match(await (await get('/')).text(), /Free for 30 days, no card needed/);
  assert.match(await (await get('/s/fade-room', [alice])).text(), /Free trial: 30 days left/);
  assert.strictEqual((await get('/api/s/fade-room/clients', [alice])).status, 200);
  assert.strictEqual((await get('/j/fade-room')).status, 200);
  app.locals.db.prepare('UPDATE shops SET created_at = ? WHERE slug = ?').run(Date.now() - 31 * 24 * 60 * 60 * 1000, 'fade-room');
  assert.match(await (await get('/s/fade-room', [alice])).text(), /Your free trial is over/);

  // After the trial: the owner sees the paywall, and nothing else works.
  assert.match(await (await get('/s/fade-room', [alice])).text(), /Switch it on · \$9\.99 a month/);
  assert.strictEqual((await get('/api/s/fade-room/clients', [alice])).status, 402);
  assert.strictEqual((await get('/j/fade-room')).status, 402);
  assert.strictEqual((await post('/j/fade-room', [], { name: 'Marcus', phone: '3055550101' })).status, 402);

  // Only the owner can start a payment, and the result of someone else's payment cannot be claimed.
  assert.strictEqual((await post('/s/fade-room/billing/checkout', [mallory])).status, 403);
  assert.strictEqual((await get('/s/fade-room/billing/done?session_id=cs_1', [mallory])).status, 403);
  const pay = await post('/s/fade-room/billing/checkout', [alice]);
  assert.strictEqual(pay.status, 303);
  assert.match(pay.headers.get('location'), /^https:\/\/checkout\.stripe\.com\//);
  assert.match(pay.headers.get('location'), /billing\/done\?session_id=%7BCHECKOUT_SESSION_ID%7D/);
  await get('/s/fade-room/billing/done?session_id=nope', [alice]);
  assert.strictEqual((await get('/api/s/fade-room/clients', [alice])).status, 402, 'an unknown session pays for nothing');

  // Coming back from Stripe switches the shop on.
  assert.strictEqual((await get('/s/fade-room/billing/done?session_id=cs_1', [alice])).status, 303);
  assert.match(await (await get('/s/fade-room', [alice])).text(), />Billing</);
  assert.strictEqual((await get('/api/s/fade-room/clients', [alice])).status, 200);
  assert.strictEqual((await get('/j/fade-room')).status, 200);
  assert.strictEqual((await post('/s/fade-room/billing/portal', [alice])).headers.get('location'), 'https://billing.stripe.com/p/session');
  assert.strictEqual((await post('/s/fade-room/billing/portal', [mallory])).status, 403);

  // The owner sets the kind of business and the reminder; nobody else can.
  assert.match(await (await get('/s/fade-room', [alice])).text(), /name="days"[^>]*value="30"/);
  assert.strictEqual((await post('/s/fade-room/reminders', [mallory], { kind: 'nails' })).status, 403);
  await post('/s/fade-room/reminders', [alice], { kind: 'nails', days: '30', text: '' });
  const page = await (await get('/s/fade-room', [alice])).text();
  assert.match(page, /value="nails" selected/);
  assert.match(page, /name="days"[^>]*value="18"/, 'a new kind brings its usual gap');
  assert.match(page, /placeholder="Time for a fill\."/);
  await post('/s/fade-room/reminders', [alice], { kind: 'nails', days: '0', text: 'Come <b>back</b>' });
  const off = await (await get('/s/fade-room', [alice])).text();
  assert.match(off, /name="days"[^>]*value="0"/);
  assert.match(off, /value="Come &lt;b&gt;back&lt;\/b&gt;"/);

  // Webhooks: forged or stale ones are refused; a cancellation switches the shop off.
  const ended = { type: 'customer.subscription.deleted', data: { object: { id: 'sub_1', customer: 'cus_1', status: 'canceled' } } };
  assert.strictEqual((await hook(ended, 'wrong')).status, 400);
  assert.strictEqual((await fetch(`${url}/stripe/webhook`, { method: 'POST', body: JSON.stringify(ended) })).status, 400);
  assert.strictEqual((await get('/api/s/fade-room/clients', [alice])).status, 200);
  assert.strictEqual((await hook({ ...ended, data: { object: { ...ended.data.object, id: 'sub_old' } } })).status, 200);
  assert.strictEqual((await get('/api/s/fade-room/clients', [alice])).status, 200, 'another subscription ending changes nothing');
  assert.strictEqual((await hook(ended)).status, 200);
  assert.strictEqual((await get('/api/s/fade-room/clients', [alice])).status, 402);
  assert.match(await (await get('/s/fade-room', [alice])).text(), /Your subscription ended/);

  // A failed payment keeps the shop on while Stripe retries.
  await hook({ type: 'customer.subscription.updated', data: { object: { id: 'sub_1', customer: 'cus_1', status: 'past_due' } } });
  assert.strictEqual((await get('/api/s/fade-room/clients', [alice])).status, 200);
});

test('demo card: anyone can make one and stamp it, and it is walled off from real shops', async (t) => {
  const { server, url } = await listen(createApp({ dbFile: ':memory:', env: { STRIPE_SECRET_KEY: 'sk_test_x' } }));
  t.after(() => server.close());
  const made = await fetch(`${url}/demo`, form({}));
  assert.strictEqual(made.status, 303);
  const id = made.headers.get('location').split('/').pop();
  assert.match(await (await fetch(`${url}/c/${id}`)).text(), /This is a demo card/);
  const stamp = () => fetch(`${url}/api/demo/${id}/stamp`, { method: 'POST' }).then((r) => r.json());
  assert.strictEqual((await stamp()).stamps, 1);
  for (let i = 0; i < 4; i++) await stamp();
  const again = await stamp();
  assert.deepStrictEqual([again.stamps, again.rewards], [0, 1], 'a full demo card redeems and starts again');
  assert.strictEqual((await fetch(`${url}/j/_demo`)).status, 404);

  // A real card cannot be stamped through the demo door.
  const { cardId } = await setupShop(url);
  assert.strictEqual((await fetch(`${url}/api/demo/${cardId}/stamp`, { method: 'POST' })).status, 404);
});

test('browser notifications: a stamp and a reminder reach a card that asked for them', async (t) => {
  const sent = [];
  const app = createApp({ dbFile: ':memory:', env: { VAPID_PUBLIC: 'pub', VAPID_PRIVATE: 'priv', BASE_URL: 'https://cards.example.com' }, webPush: async (sub, payload) => sent.push({ sub, ...JSON.parse(payload) }) });
  const { server, url } = await listen(app);
  t.after(() => server.close());
  const { cardId, act } = await setupShop(url);
  const subscribe = (body) => fetch(`${url}/api/cards/${cardId}/push`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.match(await (await fetch(`${url}/c/${cardId}`)).text(), /Turn on notifications/);
  assert.strictEqual((await subscribe({ endpoint: 'http://plain.example/x', keys: { p256dh: 'k', auth: 'a' } })).status, 400);
  assert.strictEqual((await subscribe({ endpoint: 'https://push.example/x', keys: { p256dh: 'k', auth: 'a' } })).status, 200);

  await act('stamp');
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(sent.length, 1);
  assert.match(sent[0].body, /^Stamp added\. \d+ more visits to go\.$/);
  assert.strictEqual(sent[0].url, `https://cards.example.com/c/${cardId}`);
  assert.strictEqual(sent[0].sub.endpoint, 'https://push.example/x');

  assert.strictEqual(app.locals.sendReminders(Date.now() + 40 * 24 * 60 * 60 * 1000), 1);
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(sent.length, 2);
  assert.strictEqual(sent[1].body, 'Been a while. Come see us.');
});

test('Google Wallet: the save link carries a signed card, and stamps update it', async (t) => {
  const crypto = require('node:crypto');
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const real = require('../src/gwallet');
  const calls = [];
  const googleWallet = { ...real, update: async (cfg, shop, card) => { calls.push(['update', card.stamps]); return true; }, message: async (cfg, card, header, body) => { calls.push(['message', body]); } };
  const env = { GOOGLE_WALLET_ISSUER_ID: '3388', GOOGLE_WALLET_EMAIL: 'w@x.iam.gserviceaccount.com', GOOGLE_WALLET_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }), BASE_URL: 'https://cards.example.com' };
  const app = createApp({ dbFile: ':memory:', env, googleWallet });
  const { server, url } = await listen(app);
  t.after(() => server.close());
  const { cardId, act } = await setupShop(url);

  assert.match(await (await fetch(`${url}/c/${cardId}`)).text(), /Add to Google Wallet/);
  await act('stamp');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepStrictEqual(calls, [], 'a card that was never saved is left alone');

  const save = await fetch(`${url}/c/${cardId}/google`, { redirect: 'manual' });
  const [head, body, sig] = save.headers.get('location').replace('https://pay.google.com/gp/v/save/', '').split('.');
  assert.ok(crypto.createVerify('RSA-SHA256').update(`${head}.${body}`).verify(publicKey, sig, 'base64url'), 'signed by the service account');
  const claims = JSON.parse(Buffer.from(body, 'base64url'));
  assert.strictEqual(claims.typ, 'savetowallet');
  const object = claims.payload.genericObjects[0];
  assert.strictEqual(object.id, `3388.card_${cardId}`);
  assert.strictEqual(object.barcode.value, `https://cards.example.com/c/${cardId}`);
  const picture = await fetch(`${url}/c/${cardId}/stamps.png`);
  assert.strictEqual(picture.headers.get('content-type'), 'image/png');

  await act('stamp');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepStrictEqual(calls, [['update', 2]]);
  app.locals.sendReminders(Date.now() + 40 * 24 * 60 * 60 * 1000);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepStrictEqual(calls.slice(1), [['update', 2], ['message', 'Been a while. Come see us.']]);
});

test('growth: review ask, friend bonus, open spots, win-back and the money report', async (t) => {
  const DAY = 24 * 60 * 60 * 1000;
  const sent = [];
  const googleExchange = async (cfg, code) => ({ sub: `sub-${code}`, email: `${code}@example.com`, name: code });
  const env = { GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', VAPID_PUBLIC: 'pub', VAPID_PRIVATE: 'priv', BASE_URL: 'https://cards.example.com' };
  const app = createApp({ dbFile: ':memory:', env, googleExchange, webPush: async (sub, payload) => sent.push(JSON.parse(payload).body) });
  const db = app.locals.db;
  const { server, url } = await listen(app);
  t.after(() => server.close());
  const cookiesOf = (res) => res.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) => !c.endsWith('='));
  const get = (path, cookies = []) => fetch(`${url}${path}`, { redirect: 'manual', headers: { Cookie: cookies.join('; ') } });
  const post = (path, cookies = [], data = {}) => fetch(`${url}${path}`, { ...form(data), headers: { ...form(data).headers, Cookie: cookies.join('; ') } });
  const made = await fetch(`${url}/shops`, form({ name: 'Fade Room', reward: 'Free cut', stamps: 5, color: '#0b0b0c', kind: 'barber' }));
  const to = new URL(made.headers.get('location'));
  const back = await get(`/auth/google/callback?code=alice&state=${to.searchParams.get('state')}`, cookiesOf(made));
  const alice = [cookiesOf(back).find((c) => c.startsWith('owner='))];
  const join = async (name, phone, friend = '') => (await post('/j/fade-room', [], { name, phone, friend })).headers.get('location').split('/').pop();
  const stamp = (card) => fetch(`${url}/api/s/fade-room/stamp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: alice.join('; ') }, body: JSON.stringify({ card }) }).then((r) => r.json());
  const subscribe = (card) => fetch(`${url}/api/cards/${card}/push`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: `https://push.example/${card}`, keys: { p256dh: 'k', auth: 'a' } }) });

  // Review link: only a real https link is kept, and the card carries it.
  await post('/s/fade-room/grow', alice, { review: 'javascript:alert(1)', price: '40' });
  const marcus = await join('Marcus', '3055550101');
  assert.doesNotMatch(await (await get(`/c/${marcus}`)).text(), /Leave a review/);
  await post('/s/fade-room/grow', alice, { review: 'https://g.page/r/fade/review', price: '40' });
  const page = await (await get(`/c/${marcus}`)).text();
  assert.match(page, /href="https:\/\/g\.page\/r\/fade\/review"/);
  assert.match(page, /Get a card like this for your shop/);
  assert.match(await (await get('/j/fade-room')).text(), /href="\/\?from=fade-room"/);

  // Bring a friend: both get a bonus stamp on the friend's first visit, once.
  await stamp(marcus);
  const dre = await join('Dre', '3055550102', marcus);
  const first = await stamp(dre);
  assert.strictEqual(first.card.stamps, 2);
  assert.match(first.bonus, /Friend bonus/);
  assert.strictEqual(db.prepare('SELECT stamps FROM cards WHERE id = ?').get(marcus).stamps, 2);
  assert.strictEqual((await stamp(dre)).card.stamps, 3);

  // Open spots: one message to everyone with notifications on, once a day.
  await subscribe(marcus);
  assert.match((await post('/s/fade-room/blast', alice, { text: '' })).headers.get('location'), /sent=1#blast/);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepStrictEqual(sent.splice(0), ['Open spots today. Come through.']);
  assert.match((await post('/s/fade-room/blast', alice)).headers.get('location'), /sent=wait/);

  // A reminder, then a visit within two weeks, counts as brought back at the owner's price.
  assert.strictEqual(app.locals.sendReminders(Date.now() + 22 * DAY), 1);
  db.prepare('UPDATE cards SET reminded_at = ? WHERE id = ?').run(Date.now() - 1000, marcus);
  db.prepare('UPDATE cards SET last_visit_at = ? WHERE id = ?').run(Date.now() - 22 * DAY, marcus);
  await stamp(marcus);
  assert.match(await (await get('/s/fade-room', alice)).text(), /brought back <b>1<\/b> client, about <b>\$40<\/b>/);

  // Win-back: gone two months, they get the offer, and a visit that week carries a bonus stamp.
  db.prepare('UPDATE cards SET last_visit_at = ?, stamps = 1 WHERE id = ?').run(Date.now() - 61 * DAY, marcus);
  assert.strictEqual(app.locals.sendWinbacks(), 1);
  assert.strictEqual(app.locals.sendWinbacks(), 0, 'one offer per absence');
  const won = await stamp(marcus);
  assert.strictEqual(won.card.stamps, 3);
  assert.match(won.bonus, /Welcome-back bonus/);
});

test('extras: birthday bonus, double-stamp day, slipping-away nudges and the shop kit', async (t) => {
  const DAY = 24 * 60 * 60 * 1000;
  const sent = [];
  const googleExchange = async (cfg, code) => ({ sub: `sub-${code}`, email: `${code}@example.com`, name: code });
  const env = { GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', VAPID_PUBLIC: 'pub', VAPID_PRIVATE: 'priv', BASE_URL: 'https://cards.example.com' };
  const app = createApp({ dbFile: ':memory:', env, googleExchange, webPush: async (sub, payload) => sent.push(JSON.parse(payload).body) });
  const db = app.locals.db;
  const { server, url } = await listen(app);
  t.after(() => server.close());
  const cookiesOf = (res) => res.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) => !c.endsWith('='));
  const get = (path, cookies = []) => fetch(`${url}${path}`, { redirect: 'manual', headers: { Cookie: cookies.join('; ') } });
  const post = (path, cookies = [], data = {}) => fetch(`${url}${path}`, { ...form(data), headers: { ...form(data).headers, Cookie: cookies.join('; ') } });
  const json = (path, body, cookies = []) => fetch(`${url}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookies.join('; ') }, body: JSON.stringify(body) });
  const made = await fetch(`${url}/shops`, form({ name: 'Fade Room', reward: 'Free cut', stamps: 8, color: '#0b0b0c', kind: 'barber' }));
  const to = new URL(made.headers.get('location'));
  const back = await get(`/auth/google/callback?code=alice&state=${to.searchParams.get('state')}`, cookiesOf(made));
  const alice = [cookiesOf(back).find((c) => c.startsWith('owner='))];
  const marcus = (await post('/j/fade-room', [], { name: 'Marcus', phone: '3055550101' })).headers.get('location').split('/').pop();
  const stamp = () => json('/api/s/fade-room/stamp', { card: marcus }, alice).then((r) => r.json());
  await json(`/api/cards/${marcus}/push`, { endpoint: 'https://push.example/m', keys: { p256dh: 'k', auth: 'a' } });

  // Birthday: saved as month and day, greeted on the day after 9am, bonus stamp that week.
  assert.strictEqual((await json(`/api/cards/${marcus}/birthday`, { month: 2, day: 31 })).status, 400);
  assert.deepStrictEqual(await (await json(`/api/cards/${marcus}/birthday`, { month: 7, day: 4 })).json(), { birthday: '07-04' });
  assert.strictEqual(app.locals.sendBirthdays(Date.parse('2027-07-03T18:00:00Z')), 0);
  assert.strictEqual(app.locals.sendBirthdays(Date.parse('2027-07-04T10:00:00Z')), 0, 'too early in New York');
  assert.strictEqual(app.locals.sendBirthdays(Date.parse('2027-07-04T15:00:00Z')), 1);
  assert.strictEqual(app.locals.sendBirthdays(Date.parse('2027-07-04T16:00:00Z')), 0, 'once a year');
  await new Promise((r) => setTimeout(r, 20));
  assert.match(sent.splice(0)[0], /Happy birthday from Fade Room/);
  db.prepare('UPDATE cards SET bday_at = ? WHERE id = ?').run(Date.now() - 1000, marcus);
  const first = await stamp();
  assert.strictEqual(first.card.stamps, 2);
  assert.match(first.bonus, /Birthday bonus/);
  assert.strictEqual((await stamp()).card.stamps, 3);

  // Double-stamp day: today counts twice, and the card says so.
  const today = new Date().toLocaleDateString('en-US', { timeZone: 'America/New_York', weekday: 'long' });
  const dow = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].indexOf(today);
  await post('/s/fade-room/grow', alice, { review: '', price: '40', double: String(dow), tz: 'America/New_York' });
  const doubled = await stamp();
  assert.strictEqual(doubled.card.stamps, 5);
  assert.match(doubled.bonus, /Double stamp day/);
  assert.match(await (await get(`/c/${marcus}`)).text(), new RegExp(`Double stamps every ${today}`));
  await post('/s/fade-room/grow', alice, { review: '', price: '40', double: '', tz: 'Not/AZone' });
  assert.strictEqual(db.prepare("SELECT tz FROM shops WHERE slug = 'fade-room'").get().tz, 'America/New_York');

  // Slipping away: an overdue regular shows up, and can be nudged once.
  db.prepare('UPDATE cards SET last_visit_at = ? WHERE id = ?').run(Date.now() - 40 * DAY, marcus);
  const seen = await (await get('/api/s/fade-room/insights', alice)).json();
  assert.strictEqual(seen.top[0].name, 'Marcus');
  assert.strictEqual(seen.slipping[0].reachable, true);
  await new Promise((r) => setTimeout(r, 20));
  sent.length = 0;
  assert.strictEqual((await json('/api/s/fade-room/nudge', { card: marcus }, alice)).status, 200);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepStrictEqual(sent.splice(0), ['We miss you at Fade Room. Come see us this week.']);
  assert.strictEqual((await json('/api/s/fade-room/nudge', { card: marcus }, alice)).status, 429);

  // The bill line and the kit.
  await stamp();
  assert.match(await (await get('/s/fade-room', alice)).text(), /about <b>\$40<\/b>\.<\/p><p class="paid">You pay \$9\.99 a month\./);
  assert.match(await (await get('/s/fade-room/kit', alice)).text(), /Instagram story/);
  assert.match(await (await get('/s/fade-room/stickers', alice)).text(), /Scan for your loyalty card/);
  assert.strictEqual((await get('/s/fade-room/qr.png')).headers.get('content-type'), 'image/png');
});

test('referring a shop: the sender gets a free month when the new shop pays', async (t) => {
  const realStripe = require('../src/stripe');
  const googleExchange = async (cfg, code) => ({ sub: `sub-${code}`, email: `${code}@example.com`, name: code });
  const credits = [];
  const stripeApi = { ...realStripe, addCredit: async (cfg, customer) => credits.push(customer), getCheckout: async (cfg, id) => ({ client_reference_id: id.slice(3), status: 'complete', subscription: `sub_${id}`, customer: `cus_${id}` }) };
  const env = { GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', STRIPE_SECRET_KEY: 'sk_test_x' };
  const app = createApp({ dbFile: ':memory:', env, googleExchange, stripeApi });
  const db = app.locals.db;
  const { server, url } = await listen(app);
  t.after(() => server.close());
  const cookiesOf = (res) => res.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) => !c.endsWith('='));
  const get = (path, cookies = []) => fetch(`${url}${path}`, { redirect: 'manual', headers: { Cookie: cookies.join('; ') } });
  const open = async (name, code, cookies = []) => {
    const made = await fetch(`${url}/shops`, { ...form({ name, reward: 'Free cut', stamps: 5, color: '#0b0b0c' }), headers: { ...form({}).headers, Cookie: cookies.join('; ') } });
    const to = new URL(made.headers.get('location'));
    const back = await get(`/auth/google/callback?code=${code}&state=${to.searchParams.get('state')}`, [...cookies, ...cookiesOf(made)]);
    return cookiesOf(back).find((c) => c.startsWith('owner='));
  };
  await open('Fade Room', 'alice');
  const visit = await get('/?from=fade-room');
  const bob = await open('Gloss Nails', 'bob', cookiesOf(visit));
  const id = (slug) => db.prepare('SELECT * FROM shops WHERE slug = ?').get(slug);
  assert.strictEqual(id('gloss-nails').referred_by, id('fade-room').id);

  // Fade Room is still on its trial: the free month is added to it.
  await get(`/s/gloss-nails/billing/done?session_id=cs_${id('gloss-nails').id}`, [bob]);
  assert.strictEqual(id('fade-room').bonus_days, 30);
  assert.strictEqual(id('gloss-nails').ref_rewarded, 1);
  assert.deepStrictEqual(credits, []);
});

test('without a Stripe key every shop is free', async (t) => {
  const { server, url } = await listen(createApp({ dbFile: ':memory:', env: {} }));
  t.after(() => server.close());
  const { slug, act } = await setupShop(url);
  assert.strictEqual((await act('stamp')).status, 200);
  assert.strictEqual((await fetch(`${url}/stripe/webhook`, { method: 'POST', body: '{}' })).status, 400);
  assert.doesNotMatch(await (await fetch(url)).text(), /Free for 30 days/);
  assert.strictEqual((await fetch(`${url}/s/${slug}/billing/checkout`, { method: 'POST', redirect: 'manual' })).status, 403);
});

test('privacy policy and terms pages', async (t) => {
  const { server, url } = await listen(createApp({ dbFile: ':memory:', env: {} }));
  t.after(() => server.close());
  for (const [page, words] of [['privacy', /Google API Services User Data Policy/], ['terms', /State of New York/]]) {
    const text = await (await fetch(`${url}/${page}`)).text();
    assert.match(text, words);
    assert.match(text, /Aervante LLC/);
    assert.doesNotMatch(text, /\{\{/, 'no unfilled blanks');
  }
  assert.match(await (await fetch(url)).text(), /href="\/privacy"/);
});

test('other hosts redirect to the main address, except Wallet calls', async (t) => {
  const env = { BASE_URL: 'https://usestampcard.example', CANONICAL_REDIRECT: '1' };
  const { server, url } = await listen(createApp({ dbFile: ':memory:', env }));
  t.after(() => server.close());
  const page = await fetch(`${url}/j/some-shop?x=1`, { redirect: 'manual' });
  assert.strictEqual(page.status, 301);
  assert.strictEqual(page.headers.get('location'), 'https://usestampcard.example/j/some-shop?x=1');
  assert.notStrictEqual((await fetch(`${url}/wallet/v1/devices/d/registrations/p`, { redirect: 'manual' })).status, 301);
});
