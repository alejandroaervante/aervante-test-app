// Server-rendered pages. Every dynamic value goes through esc().
const { textColor, statusText } = require('./wallet');
const { KINDS } = require('./reminders');
const { ART, artFor } = require('./art');
const fs = require('node:fs');
const path = require('node:path');

// Changes on every deploy, so phones never keep running an old copy of a script or stylesheet.
const V = Date.now().toString(36);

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

function layout(title, body, { scripts = '', bodyClass = '', bodyStyle = '', preview = '' } = {}) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light">
<meta name="theme-color" content="#f5f2ec">
<title>${esc(title)}</title>
<meta property="og:title" content="${esc(title)}">${preview ? `
<meta property="og:description" content="${esc(preview)}">
<meta name="description" content="${esc(preview)}">` : ''}
<link rel="icon" href="${ICON}">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preload" href="/fonts/inter-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/bricolage-grotesque-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/style.css?v=${V}">
</head>
<body class="${bodyClass}"${bodyStyle ? ` style="${esc(bodyStyle)}"` : ''}>
${body}
${scripts}
</body>
</html>`;
}

const GOOGLE_G = '<svg class="g" viewBox="0 0 18 18" aria-hidden="true"><path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z"/><path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z"/><path fill="#FBBC05" d="M3.97 10.72a5.4 5.4 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.33z"/><path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.59C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z"/></svg>';
const signOut = '<form method="post" action="/logout" class="inline"><button type="submit" class="linklike">Sign out</button></form>';

const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS = {
  wallet: svg('<rect x="3" y="6" width="18" height="13" rx="3"/><path d="M3 10h18M16 15h2"/>'),
  bell: svg('<path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/>'),
  scan: svg('<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M4 12h16"/>'),
  people: svg('<circle cx="9" cy="8" r="3.2"/><path d="M3 19c.6-3 3-4.6 6-4.6s5.400 1.600 6 4.600"/><path d="M16 5.200a3 3 0 0 1 0 5.600M18 14.800c1.600.600 2.700 2 3 4.200"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M12 3v2.500M12 18.500V21M3 12h2.500M18.500 12H21M5.600 5.600l1.800 1.800M16.600 16.600l1.800 1.800M5.600 18.400l1.800-1.800M16.600 7.400l1.800-1.800"/>'),
};

const kindOptions = (chosen) => Object.entries(KINDS).map(([key, k]) => `<option value="${key}"${key === chosen ? ' selected' : ''}>${k.label}</option>`).join('');
const errorBox = (msg) => (msg ? `<p class="error" role="alert">${esc(msg)}</p>` : '');
// A quiet line on every client page, so other shop owners can find us. It credits the shop that showed them.
const promo = (shop) => `<p class="promo"><a href="/?from=${esc(shop.slug)}">Get a card like this for your shop</a></p>`;
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const foot = `<footer class="foot"><a class="mark" href="/">${LOGO}Stampcard</a><span><a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></span></footer>`;

// Two even rows once a single row would get cramped.
const columns = (total) => (total <= 6 ? total : Math.ceil(total / 2));

function stampDots(total, stamps) {
  let out = '';
  for (let i = 0; i < total; i++) out += `<span class="dot${i < stamps ? ' on' : ''}"></span>`;
  return out;
}

const artSvg = (kind, cls = '') => `<svg class="card-art${cls}" viewBox="0 0 24 24" aria-hidden="true">${artFor(kind)}</svg>`;

// "every" draws all the artwork, so the home page can switch between kinds as you pick.
function cardFace(shop, card, { every = false } = {}) {
  return `<div class="card" id="card" data-kind="${esc(shop.kind || 'other')}" style="--card:${esc(shop.color)};--on:${textColor(shop.color)};--cols:${columns(shop.stamps_required)}">
  ${every ? Object.keys(ART).map((kind) => artSvg(kind, ` art-${kind}`)).join('') : artSvg(shop.kind)}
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
  return `<div class="card" style="--card:${DEMO_SHOP.color};--on:#ffffff;--cols:5">${artSvg('barber')}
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
    <ol class="steps">
      <li>
        <h3>Clients add your card</h3>
        <div class="phone" data-demo="join" aria-hidden="true"><div class="screen">
          <div class="scene s-join">
            <strong class="d-title">Fade Room</strong>
            <span class="d-lead">Free cut after 5 visits.</span>
            <span class="d-label">First name</span><span class="d-field" data-name></span>
            <span class="d-label">Mobile number</span><span class="d-field" data-phone></span>
            <span class="d-btn" data-go>Get my card</span>
          </div>
          <div class="scene s-card">
            ${demoCard('join', 0)}
            <span class="d-status">5 more visits to go</span>
            <img class="d-badge" src="/add-to-apple-wallet.svg" alt="" width="110" height="34">
            <div class="d-qr">${DEMO_QR}</div>
            <span class="d-hint">Show this to get a stamp.</span>
          </div>
        </div></div>
      </li>
      <li>
        <h3>You scan to stamp</h3>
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

function home({ error, values = {}, needsCode, google = false, price = '', trialDays = 0, signedIn = false, ownerEmail = '' }) {
  const kind = Object.hasOwn(KINDS, values.kind) ? values.kind : 'barber';
  const color = COLORS.some(([hex]) => hex === values.color) ? values.color : COLORS[0][0];
  const stamps = Number(values.stamps) >= 3 && Number(values.stamps) <= 12 ? Number(values.stamps) : 8;
  const sample = {
    shop: { name: values.name || 'Your business', reward: values.reward ?? KINDS[kind].reward, color, stamps_required: stamps, kind },
    card: { name: 'Alex', stamps: 3 },
  };
  return layout('Stampcard: the loyalty card that brings clients back', `
<header class="top"><a class="mark" href="/">${LOGO}Stampcard</a>${signedIn ? '<a href="/dashboard">My dashboard</a>' : google ? '<a href="/auth/google">Sign in</a>' : '<a href="#create">Start free</a>'}</header>
<main class="home">
  <form class="hero" id="create" method="post" action="/shops">
    <div class="hero-copy">
      <h1>The loyalty card that brings clients back.</h1>
      <p class="lead">Slow or booked up, you make more.</p>
      <p class="free"><strong>Free for ${trialDays || 30} days.</strong> No card needed. Then $9.99 a month.</p>
    </div>

    <div class="hero-card">
      <div class="preview" aria-hidden="true">${cardFace(sample.shop, sample.card, { every: true })}</div>
      <details class="tweak"${error ? ' open' : ''}>
      <summary>Change reward, visits or color</summary>
      <div class="opts">
        <label>Reward
          <input name="reward" required maxlength="40" value="${esc(values.reward ?? KINDS[kind].reward)}">
        </label>
        <label>Visits
          <input name="stamps" type="number" inputmode="numeric" min="3" max="12" required value="${stamps}">
        </label>
        <div class="label" role="radiogroup" aria-label="Card color">Color
          <div class="swatches">${COLORS.map(([hex, name]) => `
            <label title="${name}"><input type="radio" name="color" value="${hex}"${hex === color ? ' checked' : ''} aria-label="${name}"><span style="background:${hex}"></span></label>`).join('')}
          </div>
        </div>
      </div>
      </details>
    </div>

    <div class="hero-go">
      ${errorBox(error)}
      ${signedIn ? `<p class="hint signedin">Signed in as ${esc(ownerEmail)}.</p>` : ''}
      <label>Business name
        <input name="name" required maxlength="40" autocomplete="organization" placeholder="Fade Room" value="${esc(values.name)}">
      </label>
      <div class="chips" role="radiogroup" aria-label="Business type">${Object.entries(KINDS).map(([key, k]) => `
        <label><input type="radio" name="kind" value="${key}" data-reward="${esc(k.reward)}"${key === kind ? ' checked' : ''}><span>${k.label}</span></label>`).join('')}
      </div>
      ${google ? '' : `<label>Staff PIN, 4 to 8 digits
        <input name="pin" type="password" inputmode="numeric" pattern="[0-9]{4,8}" required autocomplete="new-password">
      </label>`}
      ${needsCode ? `<label>Invite code
        <input name="code" required autocomplete="off">
      </label>` : ''}
      ${google && !signedIn ? `<button type="submit" class="google">${GOOGLE_G}Continue with Google</button>` : '<button type="submit">Start free</button>'}
      <p class="hint price">Free for ${trialDays || 30} days. No card needed.</p>
      <button type="submit" class="linklike trydemo" formaction="/demo" formnovalidate>Or try a demo card first</button>
      <p class="hint agree">By continuing you agree to the <a href="/terms">Terms</a> and <a href="/privacy">Privacy Policy</a>.</p>
    </div>
  </form>
  <section class="nudge">
    <div class="nudge-copy">
      <h2>Their phone reminds them to come back.</h2>
      <p>No texting. No chasing.</p>
      <p class="math"><strong>One extra visit pays for the month.</strong></p>
    </div>
    <ul class="alerts" aria-hidden="true">
      <li><i style="background:#0b0b0c"></i><div><b>Fade Room</b><span>Time to bring that fade back.</span></div><time>now</time></li>
      <li><i style="background:#b5532c"></i><div><b>Gloss Nail Bar</b><span>Time for a fill.</span></div><time>9:41</time></li>
      <li><i style="background:#1d3b2a"></i><div><b>Corner Coffee</b><span>Your free coffee is waiting.</span></div><time>Tue</time></li>
    </ul>
  </section>
  <ul class="perks">
    <li><h3>Slow day?</h3><p>Tell every client you have open spots. One tap.</p></li>
    <li><h3>Already busy?</h3><p>Clients bring friends and leave reviews.</p></li>
    <li><h3>See the money</h3><p>How many came back, and what they spent.</p></li>
    <li><h3>iPhone and Android</h3><p>Works on both.</p></li>
    <li><h3>No app</h3><p>Clients scan your QR code.</p></li>
    <li><h3>Scan to stamp</h3><p>Use your phone camera.</p></li>
  </ul>
${DEMO}
  <section class="cta">
    <h2>Try it free for ${trialDays || 30} days.</h2>
    <a class="btn" href="#create">Start free</a>
  </section>
</main>
${foot}`, { scripts: `<script src="/home.js?v=${V}"></script>` });
}

function join({ shop, error, values = {} }) {
  return layout(`${shop.name} loyalty card`, `
<main class="page joinpage">
  ${cardFace(shop, { name: 'You', stamps: 0 })}
  <h1>${esc(shop.name)}</h1>
  <p class="lead">${esc(shop.reward)} after ${shop.stamps_required} visits.</p>
  <form method="post" action="/j/${esc(shop.slug)}" class="stack panel">
    <label>First name
      <input name="name" required maxlength="40" autocomplete="given-name" value="${esc(values.name)}">
    </label>
    <label>Mobile number
      <input name="phone" type="tel" required autocomplete="tel" value="${esc(values.phone)}">
    </label>
    ${values.friend ? `<input type="hidden" name="friend" value="${esc(values.friend)}">` : ''}
    <button type="submit">Get my card</button>
    <p class="hint agree">By continuing you agree to the <a href="/terms">Terms</a> and <a href="/privacy">Privacy Policy</a>.</p>
  </form>
  ${errorBox(error)}
  ${promo(shop)}
</main>
${foot}`, { preview: `${shop.reward} after ${shop.stamps_required} visits. Tap to add your card.`, bodyClass: 'tinted', bodyStyle: `--shop:${shop.color}` });
}

function card({ shop, card: c, qrSvg, walletEnabled, demo = false, pushKey = '', googleWallet = false }) {
  return layout(`${shop.name} loyalty card`, `
<main class="page cardpage">
  ${demo ? `<section class="demobar"><div><strong>This is a demo card</strong><span>Your clients get one like it. Tap to stamp it.</span></div><button type="button" id="demo-stamp">Stamp it</button></section>` : `<p class="hi">Hi ${esc(c.name)}</p>`}
  ${cardFace(shop, c)}
  <section class="panel progress">
    <div class="progress-top"><strong class="status" id="status" aria-live="polite">${esc(statusText(shop, c))}</strong><span id="count2">${c.stamps} of ${shop.stamps_required}</span></div>
    <div class="bar"><i id="bar" style="width:${Math.min(100, Math.round((c.stamps / shop.stamps_required) * 100))}%"></i></div>
    <p class="hint progress-foot"><span>Reward: ${esc(shop.reward)}</span><span id="last"></span></p>
    ${Number.isInteger(shop.double_day) ? `<p class="double">Double stamps every ${WEEKDAYS[shop.double_day]}</p>` : ''}
  </section>
  ${walletEnabled ? `<a class="wallet-badge" id="wallet" href="/c/${esc(c.id)}/pass.pkpass" hidden><img src="/add-to-apple-wallet.svg" alt="Add to Apple Wallet" width="178" height="55"></a>` : ''}
  ${googleWallet ? `<a class="btn gwallet" id="gwallet" href="/c/${esc(c.id)}/google" hidden>Add to Google Wallet</a>` : ''}
  ${pushKey ? '<button type="button" class="secondary notify" id="notify" hidden>Turn on notifications</button>' : ''}
  <section class="panel showqr">
    <div class="qr">${qrSvg}</div>
    <div><h2>Show this to get a stamp</h2><p class="hint">Staff scan it when you visit.</p></div>
  </section>
  ${demo ? '<a class="btn stack" href="/#create">Create my own card</a>' : `
  ${shop.review_url ? `<section class="panel ask" id="review" hidden><div><h2>Enjoying ${esc(shop.name)}?</h2><p class="hint">A quick review helps a lot.</p></div><a class="btn" id="review-go" href="${esc(shop.review_url)}" target="_blank" rel="noopener noreferrer">Leave a review</a></section>` : ''}
  <section class="panel ask" id="bday" data-birthday="${esc(c.birthday || '')}"><div><h2>Your birthday</h2><p class="hint" id="bday-hint">Add it for a birthday bonus stamp.</p></div>
    <form id="bday-form" class="bday"><select name="month" aria-label="Month" required><option value="">Month</option>${MONTHS.map((m, i) => `<option value="${i + 1}">${m.slice(0, 3)}</option>`).join('')}</select><input name="day" type="number" inputmode="numeric" min="1" max="31" placeholder="Day" aria-label="Day" required><button type="submit" class="secondary">Save</button></form></section>
  <section class="panel ask"><div><h2>Bring a friend</h2><p class="hint">You both get a bonus stamp on their first visit.</p></div><button type="button" class="secondary" id="share" data-url="/j/${esc(shop.slug)}?friend=${esc(c.id)}" data-text="${esc(`Get a ${shop.name} loyalty card. ${shop.reward} after ${shop.stamps_required} visits.`)}">Share</button></section>
  ${promo(shop)}`}
  <div class="cheer" id="cheer" role="status" hidden><div class="cheer-box"><div class="seal"></div><strong id="cheer-title"></strong><span id="cheer-sub"></span></div></div>
</main>
${foot}`, {
    bodyClass: 'tinted', bodyStyle: `--shop:${shop.color}`,
    scripts: `<script src="/card.js?v=${V}" data-card="${esc(JSON.stringify({ id: c.id, demo, pushKey }))}"></script>`,
  });
}

function staffLogin({ shop, error, google = false, hasPin = true }) {
  return layout(`${shop.name} sign in`, `
<main class="page">
  <h1>${esc(shop.name)}</h1>
  ${google ? `<a class="btn google stack" href="/auth/google">${GOOGLE_G}Continue with Google</a>
  <p class="hint stack">Staff: open your own link.</p>` : ''}
  ${hasPin ? `<form method="post" action="/s/${esc(shop.slug)}/login" class="stack">
    <label>${google ? 'Shared PIN' : 'Staff PIN'}
      <input name="pin" type="password" inputmode="numeric" required autocomplete="current-password">
    </label>
    <button type="submit"${google ? ' class="secondary"' : ''}>Sign in</button>
  </form>` : ''}
  ${errorBox(error)}
</main>
${foot}`);
}

function staff({ shop, stats, joinUrl, joinQr, walletEnabled, owner = null, billing = false, trial = null, report = null, cost = '', referUrl = '', sent = '', remind = { days: 0, sample: '' }, shopCount = 0, hasPin = true, team = [], actingAs = '' }) {
  return layout(`${shop.name} scanner`, `
<header class="top"><span class="mark">${LOGO}${esc(shop.name)}</span>${owner ? signOut : `<a href="/s/${esc(shop.slug)}/poster">QR poster</a>`}</header>
<main class="page staffpage" id="staff" data-tab="scan">
  ${trial ? `<form method="post" action="/s/${esc(shop.slug)}/billing/checkout" class="trialbar"><span>Free trial: ${trial.days} ${trial.days === 1 ? 'day' : 'days'} left</span><button type="submit" class="linklike">Switch on · ${esc(trial.price)}</button></form>` : ''}
  <div data-pane="scan">
  <div class="viewfinder">
    <video id="video" playsinline muted></video>
    <button type="button" id="start">Scan a card</button>
    <button type="button" id="stop" class="stop" hidden>Stop</button>
  </div>
  <p class="hint center" id="scan-hint"></p>

  ${report ? `<section class="report"><small>Last 30 days</small>${report.back
    ? `<p>Stampcard brought back <b>${report.back}</b> ${report.back === 1 ? 'client' : 'clients'}, about <b>$${report.money.toLocaleString('en-US')}</b>.</p><p class="paid">You pay ${esc(cost)}.</p>`
    : '<p>Clients who come back after a reminder show up here.</p>'}<span>${report.visits} ${report.visits === 1 ? 'visit' : 'visits'} stamped · $${report.price} a visit</span></section>` : ''}
  <div class="figures">
    <span><b id="stat-members">${stats.members}</b>Members</span>
    <span><b id="stat-visits">${stats.visits}</b>Visits</span>
    <span><b id="stat-rewards">${stats.rewards}</b>Rewards</span>
  </div>

  <section class="addclient">
    <h2>Add a client</h2>
    <div class="sendrow">
      <a class="btn" id="text-join" href="#">Text the link</a>
      <button type="button" class="secondary" id="copy-join">Copy link</button>
    </div>
    <details class="joincode"${stats.members === 0 ? ' open' : ''}>
      <summary>Show QR code</summary>
      <div class="qr">${joinQr}</div>
      <p class="hint"><a href="/s/${esc(shop.slug)}/kit">Open your shop kit: sign, stickers, Instagram story</a></p>
    </details>
  </section>

  </div>

  <section class="section" data-pane="clients">
    <div id="insights" hidden>
      <h2>Slipping away</h2>
      <p class="hint">Regulars who are overdue. One tap sends "We miss you."</p>
      <ul id="slipping" class="clients"></ul>
      <h2 class="gap">Your regulars</h2>
      <ul id="top" class="clients"></ul>
      <h2 class="gap">Everyone</h2>
    </div>
    <h2 id="clients-title">Clients</h2>
    <input id="search" type="search" placeholder="Search by name or number" autocomplete="off" aria-label="Search clients">
    <ul id="clients" class="clients"></ul>
  </section>

  ${owner ? `<div data-pane="settings">
  <section class="section" id="blast">
    <h2>Open spots today?</h2>
    <p class="hint">Sends one message to every client's phone. Once a day.</p>
    ${sent === 'wait' ? '<p class="saved">Already sent today. Try again tomorrow.</p>' : sent ? `<p class="saved">Sent to ${esc(sent)} ${sent === '1' ? 'client' : 'clients'}.</p>` : ''}
    <form method="post" action="/s/${esc(shop.slug)}/blast" class="remind" id="blast-form">
      <label class="wide">Message
        <input name="text" maxlength="80" placeholder="Open spots today. Come through.">
      </label>
      <button type="submit" class="wide">Send to all clients</button>
    </form>
  </section>

  <section class="section" id="grow">
    <h2>Grow</h2>
    <form method="post" action="/s/${esc(shop.slug)}/grow" class="remind">
      <label class="wide">Google review link
        <input name="review" type="url" maxlength="300" placeholder="https://g.page/r/..." value="${esc(shop.review_url)}">
      </label>
      <label class="wide">Average price of a visit, in dollars
        <input name="price" type="number" inputmode="numeric" min="1" max="99999" placeholder="${report ? report.price : ''}" value="${shop.avg_price ? esc(shop.avg_price) : ''}">
      </label>
      <label class="wide">Double-stamp day, to fill your slowest day
        <select name="double"><option value="">Off</option>${WEEKDAYS.map((d, i) => `<option value="${i}"${shop.double_day === i ? ' selected' : ''}>${d}</option>`).join('')}</select>
      </label>
      <input type="hidden" name="tz" id="tz" value="${esc(shop.tz)}">
      <button type="submit" class="secondary wide">Save</button>
    </form>
    <p class="hint">Clients are asked for a review after their second visit. The price is used for your money report.</p>
    <div class="refer"><div><strong>Refer a shop, get a free month</strong><span class="hint">When a shop you send starts paying.</span></div><button type="button" class="secondary copy-member" data-url="${esc(referUrl)}">Copy link</button></div>
  </section>

  <section class="section" id="reminders">
    <h2>Reminders</h2>
    <p class="hint">Sent to a client's Wallet card after their last visit.</p>
    <form method="post" action="/s/${esc(shop.slug)}/reminders" class="remind">
      <label>Business type
        <select name="kind">${kindOptions(shop.kind)}</select>
      </label>
      <label>Days after
        <input name="days" type="number" inputmode="numeric" min="0" max="365" value="${remind.days}">
      </label>
      <label class="wide">Message
        <input name="text" maxlength="80" placeholder="${esc(remind.sample)}" value="${esc(shop.remind_text)}">
      </label>
      <button type="submit" class="secondary wide">Save</button>
    </form>
    <p class="hint">${remind.days ? 'Leave the message blank and we write it.' : 'Off. Set days above 0 to turn on.'}</p>
  </section>

  <section class="section" id="team">
    <h2>Your team</h2>
    <p class="hint">Each person stamps from their own link.</p>
    <ul class="team">${team.map((m) => `
      <li>
        <span>${esc(m.name)}<small>${m.stamps} ${m.stamps === 1 ? 'stamp' : 'stamps'}</small></span>
        <a class="btn secondary text-member" href="#" data-name="${esc(m.name)}" data-url="${esc(m.link)}" aria-label="Text ${esc(m.name)} their link">Text link</a>
        <button type="button" class="linklike copy-member" data-url="${esc(m.link)}" aria-label="Copy ${esc(m.name)}'s link">Copy</button>
        <form method="post" action="/s/${esc(shop.slug)}/team/${esc(m.id)}/remove" class="inline"><button type="submit" class="linklike" aria-label="Remove ${esc(m.name)}">Remove</button></form>
      </li>`).join('')}
    </ul>
    <form method="post" action="/s/${esc(shop.slug)}/team" class="pinform">
      <input name="name" required maxlength="30" placeholder="First name" autocomplete="off" aria-label="Team member's name">
      <button type="submit" class="secondary">Add</button>
    </form>
    ${hasPin ? `<form method="post" action="/s/${esc(shop.slug)}/pin" class="oldpin">
      <p class="hint">Shared PIN is on.</p>
      <input type="hidden" name="pin" value="">
      <button type="submit" class="linklike">Turn off</button>
    </form>` : ''}
    <p class="hint owner-line">${esc(owner.email || owner.name)} · ${shopCount > 1 ? '<a href="/dashboard">All cards</a> · ' : ''}<a href="/#create">New card</a>${billing ? ` · <form method="post" action="/s/${esc(shop.slug)}/billing/portal" class="inline"><button type="submit" class="linklike billing">Billing</button></form>` : ''}</p>
  </section>
  </div>` : ''}
  ${actingAs ? `<p class="hint owner-line">Stamping as ${esc(actingAs)}.</p>` : ''}

  ${walletEnabled ? '' : '<p class="notice">Apple Wallet is not connected.</p>'}
</main>
<nav class="tabs" id="tabs" hidden>
  <button type="button" data-go="scan">${ICONS.scan}<span>Stamp</span></button>
  <button type="button" data-go="clients">${ICONS.people}<span>Clients</span></button>
  ${owner ? `<button type="button" data-go="settings">${ICONS.gear}<span>Settings</span></button>` : ''}
</nav>
<div class="sheet" id="result" aria-live="polite" hidden></div>`, {
    scripts: `<script src="/vendor/jsQR.js"></script>
<script src="/staff.js?v=${V}" data-shop="${esc(JSON.stringify({ slug: shop.slug, required: shop.stamps_required, name: shop.name, reward: shop.reward, joinUrl, color: shop.color, on: textColor(shop.color) }))}"></script>`,
  });
}

function dashboard({ owner, shops }) {
  const who = esc(owner.email || owner.name);
  // A new account with no card yet: say so, and point at the one thing to do.
  if (shops.length === 0) {
    return layout('Create your card', `
<header class="top"><a class="mark" href="/">${LOGO}Stampcard</a>${signOut}</header>
<main class="page">
  <h1>No card yet</h1>
  <p class="lead">Signed in as ${who}.</p>
  <a class="btn stack" href="/#create">Create a card</a>
</main>
${foot}`);
  }
  return layout('Your cards', `
<header class="top"><a class="mark" href="/">${LOGO}Stampcard</a>${signOut}</header>
<main class="page">
  <h1>Your cards</h1>
  <ul class="shoplist">${shops.map(({ shop, stats }) => `
    <li><a href="/s/${esc(shop.slug)}">
      <span class="chip" style="background:${esc(shop.color)}"></span>
      <span><b>${esc(shop.name)}</b><small>${stats.members} members · ${stats.visits} visits · ${stats.rewards} rewards</small></span>
    </a></li>`).join('')}
  </ul>
  <a class="btn secondary stack" href="/#create">New card</a>
  <p class="hint stack">${who}</p>
</main>
${foot}`);
}

function paywall({ shop, owner, price, lapsed = false, trialDays = 30, error = '' }) {
  return layout(`Switch on ${shop.name}`, `
<header class="top"><a class="mark" href="/">${LOGO}Stampcard</a>${signOut}</header>
<main class="page">
  <h1>${lapsed ? 'Your subscription ended' : 'Your free trial is over'}</h1>
  <p class="lead">Your clients and stamps are saved.</p>
  <div class="paycard">${cardFace(shop, { name: 'Your client', stamps: 2 })}</div>
  ${errorBox(error)}
  <form method="post" action="/s/${esc(shop.slug)}/billing/checkout" class="stack">
    <button type="submit">${lapsed ? 'Start again' : 'Switch it on'} · ${esc(price)}</button>
  </form>
  <p class="hint center pay-note">Cancel any time.</p>
</main>
${foot}`);
}

// The policy pages. Their text lives in src/legal as plain HTML we wrote ourselves.
const LEGAL = Object.fromEntries(['privacy', 'terms'].map((name) => [name, fs.readFileSync(path.join(__dirname, 'legal', `${name}.html`), 'utf8')]));
function legal(name, siteUrl) {
  const title = name === 'privacy' ? 'Privacy Policy' : 'Terms of Service';
  return layout(`${title} · Stampcard`, `
<header class="top"><a class="mark" href="/">${LOGO}Stampcard</a></header>
<main class="page legal">
  <h1>${title}</h1>
  ${LEGAL[name].replaceAll('{{SITE_URL}}', esc(siteUrl))}
</main>
${foot}`);
}

function teamLink({ shop, member, token }) {
  return layout(`${shop.name} team`, `
<main class="page">
  <h1>Hi ${esc(member.name)}</h1>
  <p class="lead">Stamp cards at ${esc(shop.name)} from this phone.</p>
  <form method="post" action="/t/${esc(token)}" class="stack"><button type="submit">Start stamping</button></form>
</main>
${foot}`);
}

function poster({ shop, qrSvg, joinUrl }) {
  return layout(`${shop.name} poster`, `
<main class="poster">
  <h1>${esc(shop.name)}</h1>
  <p class="poster-reward">${esc(shop.reward)} after ${shop.stamps_required} visits</p>
  <div class="qr">${qrSvg}</div>
  <p class="poster-cta">Scan to get your card</p>
  <p class="hint">${esc(joinUrl.replace(/^https?:\/\//, ''))}</p>
  <button type="button" class="no-print" id="print">Print poster</button>
  <p class="foot">Stampcard</p>
</main>`, { bodyClass: 'poster-page', scripts: `<script src="/poster.js?v=${V}"></script>` });
}

function kit({ shop, joinUrl, text }) {
  const caption = `Get your ${shop.name} loyalty card. ${shop.reward} after ${shop.stamps_required} visits. ${joinUrl.replace(/^https?:\/\//, '')}`;
  return layout(`${shop.name} shop kit`, `
<header class="top"><a class="mark" href="/s/${esc(shop.slug)}">${LOGO}${esc(shop.name)}</a><a href="/s/${esc(shop.slug)}">Back</a></header>
<main class="page">
  <h1>Your shop kit</h1>
  <p class="lead">Everything to get clients scanning, made in your colors.</p>
  <section class="section kit">
    <h2>Instagram story</h2>
    <canvas id="story" width="1080" height="1920" aria-label="Instagram story image"></canvas>
    <button type="button" id="story-save">Download image</button>
    <label class="stack">Caption
      <textarea id="caption" rows="3" readonly>${esc(caption)}</textarea>
    </label>
    <button type="button" class="secondary" id="caption-copy">Copy caption</button>
  </section>
  <section class="section kit">
    <h2>Print</h2>
    <a class="btn secondary stack" href="/s/${esc(shop.slug)}/poster">Counter sign</a>
    <a class="btn secondary stack" href="/s/${esc(shop.slug)}/stickers">Mirror stickers, six to a page</a>
  </section>
</main>`, { scripts: `<script src="/kit.js?v=${V}" data-kit="${esc(JSON.stringify({ name: shop.name, line: `${shop.reward} after ${shop.stamps_required} visits`, color: shop.color, text, qr: `/s/${shop.slug}/qr.png`, url: joinUrl.replace(/^https?:\/\//, ''), file: `${shop.slug}-story.png` }))}"></script>` });
}

function stickers({ shop, qrSvg, text }) {
  const one = `<div class="sticker" style="background:${esc(shop.color)};color:${text}"><strong>${esc(shop.name)}</strong><div class="qr">${qrSvg}</div><span>Scan for your loyalty card</span><small>${esc(shop.reward)} after ${shop.stamps_required} visits</small></div>`;
  return layout(`${shop.name} stickers`, `
<main class="stickers">
  <button type="button" class="no-print" id="print">Print stickers</button>
  <p class="hint no-print">Print on sticker paper, or on plain paper and tape them up.</p>
  <div class="sheet-grid">${one.repeat(6)}</div>
</main>`, { bodyClass: 'poster-page', scripts: `<script src="/poster.js?v=${V}"></script>` });
}

function message(title, text) {
  return layout(title, `<main class="page"><h1>${esc(title)}</h1><p class="lead">${esc(text)}</p><p class="stack"><a href="/">Back to start</a></p></main>`);
}

module.exports = { legal, home, join, card, staffLogin, staff, dashboard, paywall, teamLink, poster, kit, stickers, message };
