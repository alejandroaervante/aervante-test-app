// Server-rendered pages. Every dynamic value goes through esc().
const { textColor, statusText } = require('./wallet');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

// Curated so every card looks considered. The first is the default.
const COLORS = [
  ['#0b0b0c', 'Ink'], ['#2c2e33', 'Graphite'], ['#14233f', 'Navy'], ['#1d3b2a', 'Forest'],
  ['#5a1a1f', 'Oxblood'], ['#b5532c', 'Clay'], ['#e9e3d6', 'Sand'], ['#f5f4f0', 'Paper'],
];

// The mark: a card with two stamps collected and one to go.
const ICON = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='9' fill='%230a0a0a'/%3E%3Ccircle cx='8.5' cy='16' r='2.9' fill='%23fff'/%3E%3Ccircle cx='16' cy='16' r='2.9' fill='%23fff'/%3E%3Ccircle cx='23.5' cy='16' r='2.15' fill='none' stroke='%23fff' stroke-width='1.5'/%3E%3C/svg%3E";
const LOGO = '<svg class="logo" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="9"/><circle cx="8.5" cy="16" r="2.9"/><circle cx="16" cy="16" r="2.9"/><circle class="ring" cx="23.5" cy="16" r="2.15"/></svg>';

const json = (data) => JSON.stringify(data).replace(/</g, '\\u003c');

function layout(title, body, { scripts = '', bodyClass = '' } = {}) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#fbfbfa" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0a0a0a" media="(prefers-color-scheme: dark)">
<title>${esc(title)}</title>
<link rel="icon" href="${ICON}">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preload" href="/fonts/inter-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/style.css">
</head>
<body class="${bodyClass}">
${body}
${scripts}
</body>
</html>`;
}

const errorBox = (msg) => (msg ? `<p class="error" role="alert">${esc(msg)}</p>` : '');
const foot = `<footer class="foot"><a class="mark" href="/">${LOGO}Stampcard</a></footer>`;

// Two even rows once a single row would get cramped.
const columns = (total) => (total <= 6 ? total : Math.ceil(total / 2));

function stampDots(total, stamps) {
  let out = '';
  for (let i = 0; i < total; i++) out += `<span class="dot${i < stamps ? ' on' : ''}"></span>`;
  return out;
}

function cardFace(shop, card) {
  return `<div class="card" id="card" style="--card:${esc(shop.color)};--on:${textColor(shop.color)};--cols:${columns(shop.stamps_required)}">
  <div class="card-row">
    <span class="card-name" id="card-name">${esc(shop.name)}</span>
    <span class="card-count" id="count">${card.stamps}/${shop.stamps_required}</span>
  </div>
  <div class="dots" id="dots">${stampDots(shop.stamps_required, card.stamps)}</div>
  <div class="card-row card-foot">
    <span><small>Member</small><span>${esc(card.name)}</span></span>
    <span><small>Reward</small><span id="card-reward">${esc(shop.reward)}</span></span>
  </div>
</div>`;
}

// A stand-in QR code for the demo poster: real finder corners, made-up data.
function fauxQr() {
  const n = 21;
  const finder = (x, y) => [[0, 0], [n - 7, 0], [0, n - 7]].some(([fx, fy]) => x >= fx - 1 && x < fx + 8 && y >= fy - 1 && y < fy + 8);
  let cells = '';
  let seed = 7;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      if (!finder(x, y) && (seed >> 16) % 2) cells += `<rect x="${x}" y="${y}" width="1" height="1"/>`;
    }
  }
  const eye = (x, y) => `<path d="M${x} ${y}h7v7h-7zM${x + 1} ${y + 1}v5h5v-5z" fill-rule="evenodd"/><rect x="${x + 2}" y="${y + 2}" width="3" height="3"/>`;
  return `<svg viewBox="-1 -1 ${n + 2} ${n + 2}" shape-rendering="crispEdges">${cells}${eye(0, 0)}${eye(n - 7, 0)}${eye(0, n - 7)}</svg>`;
}

// The three steps, played out on a phone. home.js runs the loop.
const DEMO = `
  <section class="demo" id="demo" data-step="1">
    <div class="phone" aria-hidden="true">
      <div class="screen">
        <div class="note"><b>Fade Room</b><span id="demo-note">Stamp added</span></div>
        <div class="scene scene-poster">
          <small>Loyalty card</small>
          <strong>Fade Room</strong>
          <div class="demo-qr">${fauxQr()}</div>
          <span>Scan to join</span>
        </div>
        <div class="scene scene-card">
          <div class="card" style="--card:#0b0b0c;--on:#ffffff;--cols:5">
            <div class="card-row"><span class="card-name">Fade Room</span><span class="card-count" id="demo-count">0/5</span></div>
            <div class="dots" id="demo-dots">${stampDots(5, 0)}</div>
            <div class="card-row card-foot">
              <span><small>Member</small><span>Alex</span></span>
              <span><small>Reward</small><span>Free cut</span></span>
            </div>
          </div>
          <p class="demo-status" id="demo-status">Added to Wallet</p>
        </div>
        <div class="beam"></div>
      </div>
    </div>
    <div>
      <p class="eyebrow">See it in action</p>
      <ol class="steps">
        <li><h3>Print your code</h3><p>You get a QR poster for the counter, the mirror or the door.</p></li>
        <li><h3>Clients add the card</h3><p>They scan it, enter a name and number, and the card is on their phone.</p></li>
        <li><h3>Scan to stamp</h3><p>Open the scanner on any phone or tablet. When the card is full, redeem it and it starts again.</p></li>
      </ol>
    </div>
  </section>
`;

function home({ error, values = {}, needsCode }) {
  const color = COLORS.some(([hex]) => hex === values.color) ? values.color : COLORS[0][0];
  const stamps = Number(values.stamps) >= 3 && Number(values.stamps) <= 12 ? Number(values.stamps) : 8;
  const sample = {
    shop: { name: values.name || 'Your business', reward: values.reward || 'Your reward', color, stamps_required: stamps },
    card: { name: 'Alex', stamps: 3 },
  };
  return layout('Stampcard: loyalty cards for Apple Wallet', `
<header class="top"><a class="mark" href="/">${LOGO}Stampcard</a><a href="#create">Create a card</a></header>
<main class="home">
  <section class="hero">
    <h1>The loyalty card that lives in Apple&nbsp;Wallet.</h1>
    <p class="lead">Your regulars scan once and carry your card on their phone. No app to download, no paper to lose. You add a stamp with your camera.</p>
  </section>
${DEMO}
  <section class="builder" id="create">
    <div class="preview" aria-hidden="true">${cardFace(sample.shop, sample.card)}</div>
    <div>
      <h2>Create your card</h2>
      <form method="post" action="/shops">
        <label>Business name
          <input name="name" required maxlength="40" autocomplete="organization" value="${esc(values.name)}">
        </label>
        <div class="pair">
          <label>Reward
            <input name="reward" required maxlength="40" placeholder="Free visit" value="${esc(values.reward)}">
          </label>
          <label>Visits to earn it
            <input name="stamps" type="number" inputmode="numeric" min="3" max="12" required value="${stamps}">
          </label>
        </div>
        <div class="label" role="radiogroup" aria-label="Card colour">Card colour
          <div class="swatches">${COLORS.map(([hex, name]) => `
            <label title="${name}"><input type="radio" name="color" value="${hex}"${hex === color ? ' checked' : ''} aria-label="${name}"><span style="background:${hex}"></span></label>`).join('')}
          </div>
        </div>
        <label>Staff PIN, 4 to 8 digits
          <input name="pin" type="password" inputmode="numeric" pattern="[0-9]{4,8}" required autocomplete="new-password">
        </label>
        ${needsCode ? `<label>Invite code
          <input name="code" required autocomplete="off">
        </label>` : ''}
        <button type="submit">Create card</button>
      </form>
      ${errorBox(error)}
    </div>
  </section>

</main>
${foot}`, { scripts: '<script src="/home.js"></script>' });
}

function join({ shop, error, values = {} }) {
  return layout(`Join ${shop.name}`, `
<main class="page">
  <p class="eyebrow">Loyalty card</p>
  <h1>${esc(shop.name)}</h1>
  <p class="lead">${esc(shop.reward)} after ${shop.stamps_required} visits.</p>
  <form method="post" action="/j/${esc(shop.slug)}" class="stack">
    <label>First name
      <input name="name" required maxlength="40" autocomplete="given-name" value="${esc(values.name)}">
    </label>
    <label>Mobile number
      <input name="phone" type="tel" required autocomplete="tel" value="${esc(values.phone)}">
    </label>
    <button type="submit">Get my card</button>
  </form>
  ${errorBox(error)}
  <p class="hint stack">Already have a card? Enter the same number to open it.</p>
</main>
${foot}`);
}

function card({ shop, card: c, qrSvg, walletEnabled }) {
  return layout(`${shop.name} loyalty card`, `
<main class="page">
  ${cardFace(shop, c)}
  <p class="status" id="status" aria-live="polite">${esc(statusText(shop, c))}</p>
  ${walletEnabled ? `<a class="btn wallet-btn" id="wallet" href="/c/${esc(c.id)}/pass.pkpass" hidden>Add to Apple Wallet</a>` : ''}
  <div class="qr">${qrSvg}</div>
  <p class="hint center">Show this code to collect a stamp.</p>
</main>
${foot}`, {
    scripts: `<script>window.CARD = ${json({ id: c.id })};</script>
<script src="/card.js"></script>`,
  });
}

function staffLogin({ shop, error }) {
  return layout(`${shop.name} staff`, `
<main class="page">
  <p class="eyebrow">Staff</p>
  <h1>${esc(shop.name)}</h1>
  <form method="post" action="/s/${esc(shop.slug)}/login" class="stack">
    <label>Staff PIN
      <input name="pin" type="password" inputmode="numeric" required autofocus autocomplete="current-password">
    </label>
    <button type="submit">Sign in</button>
  </form>
  ${errorBox(error)}
</main>
${foot}`);
}

function staff({ shop, stats, joinUrl, walletEnabled }) {
  return layout(`${shop.name} scanner`, `
<header class="top"><span class="mark">${esc(shop.name)}</span><a href="/s/${esc(shop.slug)}/poster">QR poster</a></header>
<main class="page" style="padding-top:8px">
  <div class="figures">
    <span><b id="stat-members">${stats.members}</b>Members</span>
    <span><b id="stat-visits">${stats.visits}</b>Visits</span>
    <span><b id="stat-rewards">${stats.rewards}</b>Rewards</span>
  </div>

  <div class="viewfinder">
    <video id="video" playsinline muted></video>
    <button type="button" id="start">Start scanning</button>
  </div>
  <p class="hint center" id="scan-hint">Point the camera at a client's card.</p>
  <div id="result" aria-live="polite" hidden></div>

  <section class="section">
    <h2>Clients</h2>
    <input id="search" type="search" placeholder="Search by name or number" autocomplete="off" aria-label="Search clients">
    <ul id="clients" class="clients"></ul>
  </section>

  ${walletEnabled ? '' : '<p class="notice">Apple Wallet is not connected yet. Clients get a web card until it is.</p>'}
  <p class="hint share">Clients join at <a href="${esc(joinUrl)}">${esc(joinUrl.replace(/^https?:\/\//, ''))}</a></p>
</main>`, {
    scripts: `<script>window.SHOP = ${json({ slug: shop.slug, required: shop.stamps_required })};</script>
<script src="/vendor/jsQR.js"></script>
<script src="/staff.js"></script>`,
  });
}

function poster({ shop, qrSvg, joinUrl }) {
  return layout(`${shop.name} poster`, `
<main class="poster">
  <p class="eyebrow">Loyalty card</p>
  <h1>${esc(shop.name)}</h1>
  <p class="poster-reward">${esc(shop.reward)} after ${shop.stamps_required} visits</p>
  <div class="qr">${qrSvg}</div>
  <p class="poster-cta">Scan to add it to your phone</p>
  <p class="hint">${esc(joinUrl.replace(/^https?:\/\//, ''))}</p>
  <button type="button" class="no-print" onclick="window.print()">Print poster</button>
  <p class="foot">Stampcard</p>
</main>`, { bodyClass: 'poster-page' });
}

function message(title, text) {
  return layout(title, `<main class="page"><h1>${esc(title)}</h1><p class="lead">${esc(text)}</p><p class="stack"><a href="/">Back to start</a></p></main>`);
}

module.exports = { home, join, card, staffLogin, staff, poster, message };
