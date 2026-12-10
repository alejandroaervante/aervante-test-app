// Apple Wallet: builds signed .pkpass files and pushes updates through APNs.
// Everything here is optional: without certificates the app runs as web cards only.
const fs = require('node:fs');
const http2 = require('node:http2');
const sharp = require('sharp');
const { PKPass } = require('passkit-generator');
const { artFor } = require('./art');

// Accepts PEM text, a file path, or base64-encoded PEM (handy for host env vars).
function loadPem(value) {
  if (!value) return null;
  if (value.includes('-----BEGIN')) return value.replace(/\\n/g, '\n');
  if (fs.existsSync(value)) return fs.readFileSync(value, 'utf8');
  const decoded = Buffer.from(value, 'base64').toString('utf8');
  return decoded.includes('-----BEGIN') ? decoded : null;
}

function loadConfig(env = process.env) {
  const cfg = {
    passTypeId: env.PASS_TYPE_ID,
    teamId: env.APPLE_TEAM_ID,
    signerCert: loadPem(env.PASS_CERT),
    signerKey: loadPem(env.PASS_KEY),
    signerKeyPassphrase: env.PASS_KEY_PASSPHRASE || undefined,
    wwdr: loadPem(env.WWDR_CERT),
  };
  const ready = cfg.passTypeId && cfg.teamId && cfg.signerCert && cfg.signerKey && cfg.wwdr;
  return ready ? cfg : null;
}

const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const rgb = (hex) => `rgb(${hexToRgb(hex).join(', ')})`;

// White text on dark cards, near-black on light ones.
function textColor(hex) {
  const [r, g, b] = hexToRgb(hex);
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#111111' : '#ffffff';
}

function stripSvg(shop, stamps) {
  const W = 375, H = 123, total = shop.stamps_required;
  const fg = textColor(shop.color);
  const rows = total > 6 ? 2 : 1;
  const perRow = Math.ceil(total / rows);
  const r = rows === 1 ? Math.min(24, (W - 40) / perRow / 2 - 5) : 20;
  const gapX = (W - 40) / perRow;
  const gapY = H / rows;
  let out = '';
  for (let i = 0; i < total; i++) {
    const row = Math.floor(i / perRow);
    const inRow = row === rows - 1 ? total - perRow * row : perRow;
    const x = (W - gapX * inRow) / 2 + gapX * ((i % perRow) + 0.5);
    const y = gapY * (row + 0.5);
    if (i < stamps) {
      out += `<circle cx="${x}" cy="${y}" r="${r}" fill="${fg}"/>` +
        `<path d="M${x - r * 0.42} ${y} l${r * 0.3} ${r * 0.32} l${r * 0.55} -${r * 0.62}" ` +
        `fill="none" stroke="${shop.color}" stroke-width="${r * 0.2}" stroke-linecap="round" stroke-linejoin="round"/>`;
    } else {
      out += `<circle cx="${x}" cy="${y}" r="${r - 1.5}" fill="none" stroke="${fg}" stroke-opacity="0.45" stroke-width="2.5"/>`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<rect width="${W}" height="${H}" fill="${shop.color}"/>` +
    `<g transform="translate(262 4) rotate(-12 60 60) scale(5)" fill="none" stroke="${fg}" stroke-opacity="0.13" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round">${artFor(shop.kind)}</g>` +
    `${out}</svg>`;
}

function iconSvg(shop) {
  const fg = textColor(shop.color);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="87" height="87" viewBox="0 0 87 87">` +
    `<rect width="87" height="87" rx="18" fill="${shop.color}"/>` +
    `<circle cx="43.5" cy="43.5" r="24" fill="${fg}"/>` +
    `<path d="M32 44 l8 9 l16 -18" fill="none" stroke="${shop.color}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

const png = (svg, width) => sharp(Buffer.from(svg), { density: 300 }).resize({ width }).png().toBuffer();

function statusText(shop, card) {
  if (card.stamps >= shop.stamps_required) return `Reward ready: ${shop.reward}`;
  const left = shop.stamps_required - card.stamps;
  return `${left} more ${left === 1 ? 'visit' : 'visits'} to go`;
}

async function buildPass(cfg, shop, card, baseUrl) {
  const fg = textColor(shop.color);
  const passJson = {
    formatVersion: 1,
    passTypeIdentifier: cfg.passTypeId,
    teamIdentifier: cfg.teamId,
    serialNumber: card.id,
    organizationName: shop.name,
    description: `${shop.name} loyalty card`,
    logoText: shop.name,
    backgroundColor: rgb(shop.color),
    foregroundColor: rgb(fg),
    labelColor: rgb(fg),
    barcodes: [{
      format: 'PKBarcodeFormatQR',
      message: `${baseUrl}/c/${card.id}`,
      messageEncoding: 'iso-8859-1',
    }],
    storeCard: {
      headerFields: [{
        key: 'stamps',
        label: 'STAMPS',
        value: `${card.stamps}/${shop.stamps_required}`,
        changeMessage: `${shop.name}: you now have %@ stamps`,
      }],
      secondaryFields: [
        { key: 'member', label: 'MEMBER', value: card.name },
        { key: 'status', label: 'STATUS', value: statusText(shop, card), changeMessage: '%@' },
      ],
      backFields: [
        // Changing this text is what puts a reminder on the lock screen.
        { key: 'note', label: `From ${shop.name}`, value: card.reminder || 'Thanks for being a regular.', changeMessage: '%@' },
        { key: 'reward', label: 'Reward', value: `${shop.reward} after ${shop.stamps_required} visits` },
        { key: 'earned', label: 'Rewards earned so far', value: String(card.rewards) },
        { key: 'link', label: 'Your card online', value: `${baseUrl}/c/${card.id}` },
      ],
    },
  };
  // Apple only accepts an HTTPS web service, so live updates need a real deployment.
  if (baseUrl.startsWith('https://')) {
    passJson.webServiceURL = `${baseUrl}/wallet/`;
    passJson.authenticationToken = card.auth_token;
  }

  const strip = stripSvg(shop, card.stamps);
  const icon = iconSvg(shop);
  const pass = new PKPass({
    'pass.json': Buffer.from(JSON.stringify(passJson)),
    'icon.png': await png(icon, 29),
    'icon@2x.png': await png(icon, 58),
    'icon@3x.png': await png(icon, 87),
    'strip.png': await png(strip, 375),
    'strip@2x.png': await png(strip, 750),
    'strip@3x.png': await png(strip, 1125),
  }, {
    wwdr: cfg.wwdr,
    signerCert: cfg.signerCert,
    signerKey: cfg.signerKey,
    signerKeyPassphrase: cfg.signerKeyPassphrase,
  });
  return pass.getAsBuffer();
}

// Tells Wallet on each registered device to fetch the latest pass.
// `onGone` is called for tokens Apple reports as no longer valid.
function pushUpdate(cfg, tokens, onGone = () => {}) {
  if (!cfg || tokens.length === 0) return;
  const client = http2.connect('https://api.push.apple.com', {
    cert: cfg.signerCert,
    key: cfg.signerKey,
    passphrase: cfg.signerKeyPassphrase,
  });
  client.on('error', (err) => console.error('APNs connection failed:', err.message));
  let pending = tokens.length;
  const done = () => { if (--pending === 0) client.close(); };
  for (const token of tokens) {
    const req = client.request({
      ':method': 'POST',
      ':path': `/3/device/${token}`,
      'apns-topic': cfg.passTypeId,
      'apns-push-type': 'background',
      'content-type': 'application/json',
    });
    req.on('response', (headers) => {
      const status = headers[':status'];
      if (status === 410) onGone(token);
      else if (status !== 200) console.error(`APNs push rejected (${status}) for a device`);
    });
    req.on('error', (err) => { console.error('APNs push failed:', err.message); });
    req.on('close', done);
    req.end('{}');
  }
}

// The stamps and the shop's mark as pictures, for Google Wallet to fetch.
const stampsPng = (shop, stamps) => png(stripSvg(shop, stamps), 1032);
const iconPng = (shop) => png(iconSvg(shop), 256);

module.exports = { loadConfig, buildPass, pushUpdate, textColor, statusText, stampsPng, iconPng };
