// Google Wallet: a card for Android phones, kept in step with the stamp count.
// Optional, like Apple Wallet: without an issuer and a service account the app runs without it.
const crypto = require('node:crypto');
const { statusText } = require('./wallet');

const API = 'https://walletobjects.googleapis.com/walletobjects/v1';

function loadConfig(env = process.env) {
  let key = env.GOOGLE_WALLET_KEY || '';
  if (key && !key.includes('-----BEGIN')) key = Buffer.from(key, 'base64').toString('utf8');
  key = key.replace(/\\n/g, '\n');
  const cfg = { issuerId: env.GOOGLE_WALLET_ISSUER_ID, email: env.GOOGLE_WALLET_EMAIL, key };
  return cfg.issuerId && cfg.email && key.includes('-----BEGIN') ? cfg : null;
}

const b64 = (data) => Buffer.from(data).toString('base64url');
function signJwt(cfg, claims) {
  const head = `${b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64(JSON.stringify(claims))}`;
  return `${head}.${crypto.createSign('RSA-SHA256').update(head).sign(cfg.key).toString('base64url')}`;
}

const classId = (cfg, shop) => `${cfg.issuerId}.shop_${shop.id}`;
const objectId = (cfg, card) => `${cfg.issuerId}.card_${card.id}`;
const text = (value) => ({ defaultValue: { language: 'en-US', value: String(value) } });

// The card as Google Wallet shows it. The picture of the stamps is drawn by this site;
// its address changes with the count so phones fetch the new one.
function cardObject(cfg, shop, card, baseUrl) {
  const link = `${baseUrl}/c/${card.id}`;
  return {
    id: objectId(cfg, card),
    classId: classId(cfg, shop),
    state: 'ACTIVE',
    hexBackgroundColor: shop.color,
    cardTitle: text(shop.name),
    subheader: text(card.name),
    header: text(statusText(shop, card)),
    logo: { sourceUri: { uri: `${baseUrl}/c/${card.id}/icon.png` }, contentDescription: text(shop.name) },
    heroImage: { sourceUri: { uri: `${baseUrl}/c/${card.id}/stamps.png?n=${card.stamps}-${shop.stamps_required}` }, contentDescription: text(`${card.stamps} of ${shop.stamps_required} stamps`) },
    textModulesData: [
      { id: 'stamps', header: 'Stamps', body: `${card.stamps} of ${shop.stamps_required}` },
      { id: 'reward', header: 'Reward', body: shop.reward },
    ],
    barcode: { type: 'QR_CODE', value: link, alternateText: 'Show this to get a stamp' },
    linksModuleData: { uris: [{ id: 'card', uri: link, description: 'Your card online' }] },
  };
}

// The link behind "Add to Google Wallet". It carries the whole card, signed, so nothing
// has to be created ahead of time.
function saveUrl(cfg, shop, card, baseUrl) {
  const token = signJwt(cfg, {
    iss: cfg.email, aud: 'google', typ: 'savetowallet', iat: Math.floor(Date.now() / 1000),
    origins: [new URL(baseUrl).origin],
    payload: { genericClasses: [{ id: classId(cfg, shop) }], genericObjects: [cardObject(cfg, shop, card, baseUrl)] },
  });
  return `https://pay.google.com/gp/v/save/${token}`;
}

let cached = { token: '', until: 0, email: '' };
async function accessToken(cfg) {
  if (cached.email === cfg.email && cached.until > Date.now() + 60000) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const assertion = signJwt(cfg, { iss: cfg.email, scope: 'https://www.googleapis.com/auth/wallet_object.issuer', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google sign-in for Wallet failed: ${data.error_description || res.status}`);
  cached = { token: data.access_token, until: Date.now() + data.expires_in * 1000, email: cfg.email };
  return cached.token;
}

async function call(cfg, method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${await accessToken(cfg)}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.status;
}

// After a stamp: redraw the card on the phone. Returns false when the phone never saved it.
async function update(cfg, shop, card, baseUrl) {
  const { id, classId: _c, ...changes } = cardObject(cfg, shop, card, baseUrl);
  return (await call(cfg, 'PATCH', `/genericObject/${encodeURIComponent(id)}`, changes)) !== 404;
}

// A message that also buzzes the phone. Google allows a few of these a day per card.
async function message(cfg, card, header, body) {
  const id = objectId(cfg, card);
  return call(cfg, 'POST', `/genericObject/${encodeURIComponent(id)}/addMessage`, {
    message: { id: `m${Date.now()}`, header, body, messageType: 'TEXT_AND_NOTIFY' },
  });
}

module.exports = { loadConfig, saveUrl, update, message, cardObject, signJwt };
