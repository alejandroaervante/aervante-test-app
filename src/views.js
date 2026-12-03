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
<meta name="color-scheme" content="light">
<meta name="theme-color" content="#fbfbfa">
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

// A real QR code for the demo screens, drawn once at startup.
function demoQr() {
  const { modules } = require('qrcode').create('https://stampcard.example/c/demo', { errorCorrectionLevel: 'M' });
  let d = '';
  for (let y = 0; y < modules.size; y++) {
    for (let x = 0; x < modules.size; x++) {
      if (!modules.data[y * modules.size + x]) continue;
      let run = 1;
      while (x + run < modules.size && modules.data[y * modules.size + x + run]) run++;
      d += `M${x} ${y}h${run}v1h-${run}z`;
      x += run;
    }
  }
  const cells = `<path d="${d}"/>`;
  return `<svg viewBox="-1 -1 ${modules.size + 2} ${modules.size + 2}" shape-rendering="crispEdges">${cells}</svg>`;
}
const DEMO_QR = demoQr();
const DEMO_SHOP = { name: 'Fade Room', reward: 'Free cut', color: '#0b0b0c', stamps_required: 5 };

function demoCard(id, stamps) {
  return `<div class="card" style="--card:${DEMO_SHOP.color};--on:#ffffff;--cols:5">
  <div class="card-row"><span class="card-name">${DEMO_SHOP.name}</span><span class="card-count" data-count>${stamps}/5</span></div>
  <div class="dots" data-dots>${stampDots(5, stamps)}</div>
  <div class="card-row card-foot">
    <span><small>Member</small><span>Alex</span></span>
    <span><small>Reward</small><span>${DEMO_SHOP.reward}</span></span>
  </div>
</div>`;
}

// The two steps, each played out on the app's own screens. home.js runs the loops.
const DEMO = `
  <section class="demo" id="demo">
    <p class="eyebrow">See it in action</p>
    <ol class="steps">
      <li>
        <div class="step-text"><h3>Clients add the card</h3><p>They scan your code, enter a name and number, and the card is on their phone.</p></div>
        <div class="phone" data-demo="join" aria-hidden="true"><div class="screen">
          <div class="scene s-join">
            <small class="d-eyebrow">Loyalty card</small>
            <strong class="d-title">Fade Room</strong>
            <span class="d-lead">Free cut after 5 visits.</span>
            <span class="d-label">First name</span><span class="d-field" data-name></span>
            <span class="d-label">Mobile number</span><span class="d-field" data-phone></span>
            <span class="d-btn" data-go>Get my card</span>
          </div>
          <div class="scene s-card">
            ${demoCard('join', 0)}
            <span class="d-status">5 more visits to go</span>
            <span class="d-btn d-wallet">Add to Apple Wallet</span>
            <div class="d-qr">${DEMO_QR}</div>
            <span class="d-hint">Show this code to collect a stamp.</span>
          </div>
        </div></div>
      </li>
      <li>
        <div class="step-text"><h3>Scan to stamp</h3><p>Open the scanner on any phone or tablet. When the card is full, redeem it and it starts again.</p></div>
        <div class="phone" data-demo="scan" aria-hidden="true"><div class="screen">
          <div class="scene s-scan">
            <div class="d-finder"><div class="d-target">${DEMO_QR}</div><div class="beam"></div></div>
            <div class="d-result">
              <span class="d-who">Alex</span>
              <strong class="d-big" data-big>2 / 5</strong>
              <span class="d-ok" data-ok>Stamp added</span>
              <span class="d-hint" data-left>3 more visits to go</span>
              <span class="d-btn" data-redeem>Redeem reward</span>
            </div>
          </div>
        </div></div>
      </li>
    </ol>
  </section>
`;

function home({ error, values = {}, needsCode }) {
  const color = COLORS.some(([hex]) => hex === values.color) ? values.color : COLORS[0][0];
  const stamps = Number(values.stamps) >= 3 && Number(values.stamps) <= 12 ? Number(values.stamps) : 8;
  const sample = {
    shop: { name: values.name || 'Your business', reward: values.reward ?? 'Free visit', color, stamps_required: stamps },
    card: { name: 'Alex', stamps: 3 },
  };
  return layout('Stampcard: loyalty cards for Apple Wallet', `
<header class="top"><a class="mark" href="/">${LOGO}Stampcard</a><a href="#create">Create my card</a></header>
<main class="home">
  <section class="hero" id="create">
    <div class="hero-copy">
      <h1>The loyalty card that lives in Apple&nbsp;Wallet.</h1>
      <p class="lead">Regulars scan once and carry your card on their phone. You stamp it with your camera. No app, no paper, no hardware.</p>
    </div>
    <div class="preview" aria-hidden="true">${cardFace(sample.shop, sample.card)}</div>
    <div class="signup">
      <h2>Make yours now. It takes a minute.</h2>
      ${errorBox(error)}
      <form method="post" action="/shops">
        <label>Business name
          <input name="name" required maxlength="40" autocomplete="organization" placeholder="Fade Room" value="${esc(values.name)}">
        </label>
        <div class="pair">
          <label>Reward
            <input name="reward" required maxlength="40" value="${esc(values.reward ?? 'Free visit')}">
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
        <label>Choose a staff PIN, 4 to 8 digits
          <input name="pin" type="password" inputmode="numeric" pattern="[0-9]{4,8}" required autocomplete="new-password">
        </label>
        ${needsCode ? `<label>Invite code
          <input name="code" required autocomplete="off">
        </label>` : ''}
        <button type="submit">Create my card</button>
      </form>
      <p class="hint assure">No payment details. No app for you or your clients.</p>
    </div>
  </section>
${DEMO}
  <section class="closer">
    <h2>Your regulars are one scan away.</h2>
    <a class="btn" href="#create">Create my card</a>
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

function staff({ shop, stats, joinUrl, joinQr, walletEnabled }) {
  return layout(`${shop.name} scanner`, `
<header class="top"><span class="mark">${esc(shop.name)}</span><a href="/s/${esc(shop.slug)}/poster">QR poster</a></header>
<main class="page" style="padding-top:8px">
  <div class="figures">
    <span><b id="stat-members">${stats.members}</b>Members</span>
    <span><b id="stat-visits">${stats.visits}</b>Visits</span>
    <span><b id="stat-rewards">${stats.rewards}</b>Rewards</span>
  </div>

  <details class="joincode">
    <summary>New client? Show the join code</summary>
    <div class="qr">${joinQr}</div>
    <p class="hint">They scan this with their phone camera to get their card. <a href="/s/${esc(shop.slug)}/poster">Print it as a poster</a></p>
  </details>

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
