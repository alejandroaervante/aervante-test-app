// Server-rendered pages. Every dynamic value goes through esc().
const { textColor, statusText } = require('./wallet');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

function layout(title, body, { scripts = '', bodyClass = '' } = {}) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<link rel="stylesheet" href="/style.css">
</head>
<body class="${bodyClass}">
${body}
${scripts}
</body>
</html>`;
}

const errorBox = (msg) => (msg ? `<p class="error" role="alert">${esc(msg)}</p>` : '');

function stampDots(shop, stamps) {
  let out = '';
  for (let i = 0; i < shop.stamps_required; i++) {
    out += `<span class="dot${i < stamps ? ' on' : ''}"></span>`;
  }
  return out;
}

function cardFace(shop, card) {
  const fg = textColor(shop.color);
  return `<div class="card" style="background:${esc(shop.color)};color:${fg}">
  <div class="card-top">
    <strong>${esc(shop.name)}</strong>
    <span><small>STAMPS</small><b id="count">${card.stamps}/${shop.stamps_required}</b></span>
  </div>
  <div class="dots" id="dots">${stampDots(shop, card.stamps)}</div>
  <div class="card-bottom">
    <span><small>MEMBER</small>${esc(card.name)}</span>
    <span><small>STATUS</small><span id="status">${esc(statusText(shop, card))}</span></span>
  </div>
</div>`;
}

function home({ error, values = {}, needsCode }) {
  return layout('Stampcard: loyalty cards in Apple Wallet', `
<main class="wrap">
  <header class="hero">
    <h1>Loyalty cards that live in your clients' Apple Wallet</h1>
    <p>Clients scan a QR code at your shop and get a stamp card on their phone. No app for them to download. You stamp it with your phone camera.</p>
  </header>
  <section class="panel">
    <h2>Set up your shop</h2>
    ${errorBox(error)}
    <form method="post" action="/shops">
      <label>Shop name
        <input name="name" required maxlength="40" placeholder="Fade Factory" value="${esc(values.name)}">
      </label>
      <label>Reward
        <input name="reward" required maxlength="40" placeholder="Free haircut" value="${esc(values.reward || 'Free haircut')}">
      </label>
      <div class="row">
        <label>Visits needed
          <input name="stamps" type="number" min="3" max="12" required value="${esc(values.stamps || 10)}">
        </label>
        <label>Card colour
          <input name="color" type="color" value="${esc(values.color || '#111827')}">
        </label>
      </div>
      <label>Staff PIN (4 to 8 digits)
        <input name="pin" type="password" inputmode="numeric" pattern="[0-9]{4,8}" required autocomplete="new-password">
      </label>
      ${needsCode ? `<label>Invite code
        <input name="code" required autocomplete="off">
      </label>` : ''}
      <button type="submit">Create my card</button>
    </form>
  </section>
</main>`);
}

function join({ shop, error, values = {} }) {
  return layout(`Join ${shop.name}`, `
<main class="wrap narrow">
  <h1>${esc(shop.name)}</h1>
  <p class="lead">Get <strong>${esc(shop.reward.toLowerCase())}</strong> after ${shop.stamps_required} visits. Your card goes straight on your phone.</p>
  ${errorBox(error)}
  <form method="post" action="/j/${esc(shop.slug)}" class="panel">
    <label>First name
      <input name="name" required maxlength="40" autocomplete="given-name" value="${esc(values.name)}">
    </label>
    <label>Mobile number
      <input name="phone" type="tel" required autocomplete="tel" value="${esc(values.phone)}">
    </label>
    <button type="submit">Get my card</button>
    <p class="hint">Already joined? Enter the same number to get your card back.</p>
  </form>
</main>`);
}

function card({ shop, card: c, qrSvg, walletEnabled }) {
  return layout(`${shop.name} loyalty card`, `
<main class="wrap narrow">
  ${cardFace(shop, c)}
  ${walletEnabled ? `<a class="wallet-btn" id="wallet" href="/c/${esc(c.id)}/pass.pkpass" hidden>Add to Apple Wallet</a>` : ''}
  <div class="qr">${qrSvg}</div>
  <p class="hint center">Show this code at ${esc(shop.name)} to collect a stamp.</p>
</main>`, {
    scripts: `<script>window.CARD = ${JSON.stringify({ id: c.id, required: shop.stamps_required }).replace(/</g, '\\u003c')};</script>
<script src="/card.js"></script>`,
  });
}

function staffLogin({ shop, error }) {
  return layout(`${shop.name} staff`, `
<main class="wrap narrow">
  <h1>${esc(shop.name)}</h1>
  <p class="lead">Enter the staff PIN to scan cards.</p>
  ${errorBox(error)}
  <form method="post" action="/s/${esc(shop.slug)}/login" class="panel">
    <label>Staff PIN
      <input name="pin" type="password" inputmode="numeric" required autofocus autocomplete="current-password">
    </label>
    <button type="submit">Sign in</button>
  </form>
</main>`);
}

function staff({ shop, stats, joinUrl, walletEnabled }) {
  return layout(`${shop.name} scanner`, `
<main class="wrap narrow">
  <header class="staff-head">
    <h1>${esc(shop.name)}</h1>
    <a href="/s/${esc(shop.slug)}/poster">QR poster</a>
  </header>
  <div class="stats">
    <span>Members <b id="stat-members">${stats.members}</b></span>
    <span>Visits <b id="stat-visits">${stats.visits}</b></span>
    <span>Rewards <b id="stat-rewards">${stats.rewards}</b></span>
  </div>
  ${walletEnabled ? '' : '<p class="notice">Apple Wallet is not connected yet, so clients get a web card for now.</p>'}

  <section class="panel">
    <div class="viewfinder" id="viewfinder">
      <video id="video" playsinline muted></video>
      <button type="button" id="start">Start camera</button>
    </div>
    <p class="hint center" id="scan-hint">Point the camera at a client's card.</p>
    <div id="result" hidden></div>
  </section>

  <section class="panel">
    <h2>Find a client</h2>
    <input id="search" type="search" placeholder="Name or phone number" autocomplete="off">
    <ul id="clients" class="clients"></ul>
  </section>

  <p class="hint center">Clients join at <a href="${esc(joinUrl)}">${esc(joinUrl)}</a></p>
</main>`, {
    scripts: `<script>window.SHOP = ${JSON.stringify({ slug: shop.slug, required: shop.stamps_required, reward: shop.reward }).replace(/</g, '\\u003c')};</script>
<script src="/vendor/jsQR.js"></script>
<script src="/staff.js"></script>`,
  });
}

function poster({ shop, qrSvg, joinUrl }) {
  return layout(`${shop.name} poster`, `
<main class="poster">
  <h1>${esc(shop.name)}</h1>
  <p class="poster-reward">${esc(shop.reward)} after ${shop.stamps_required} visits</p>
  <div class="qr big">${qrSvg}</div>
  <p class="poster-cta">Scan to get your loyalty card</p>
  <p class="hint">${esc(joinUrl)}</p>
  <button type="button" class="no-print" onclick="window.print()">Print</button>
</main>`, { bodyClass: 'poster-page' });
}

function message(title, text) {
  return layout(title, `<main class="wrap narrow"><h1>${esc(title)}</h1><p class="lead">${esc(text)}</p><p><a href="/">Back to start</a></p></main>`);
}

module.exports = { home, join, card, staffLogin, staff, poster, message };
