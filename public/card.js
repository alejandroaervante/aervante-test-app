// Keeps the web card in step with the shop's scanner, and offers Apple Wallet on Apple devices.
(function () {
  var CARD = JSON.parse(document.currentScript.dataset.card);
  var wallet = document.getElementById('wallet');
  var apple = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);
  if (wallet && apple) wallet.hidden = false;
  var gwallet = document.getElementById('gwallet');
  if (gwallet && !apple) gwallet.hidden = false;

  var dots = document.getElementById('dots').children;
  var shown = null, rewards = null;
  var cheer = document.getElementById('cheer');
  var cheerTimer;

  function ago(ms) {
    if (!ms) return '';
    var mins = Math.round((Date.now() - ms) / 60000);
    if (mins < 2) return 'Stamped just now';
    if (mins < 60) return 'Stamped ' + mins + ' min ago';
    var days = Math.floor((Date.now() - ms) / 86400000);
    if (days < 1) return 'Stamped today';
    return days === 1 ? 'Last visit yesterday' : 'Last visit ' + days + ' days ago';
  }

  // A full-screen moment when the shop stamps the card, so the client sees it land.
  function celebrate(kind, title, sub) {
    cheer.querySelector('.seal').className = 'seal' + (kind === 'gift' ? ' gift' : '');
    document.getElementById('cheer-title').textContent = title;
    document.getElementById('cheer-sub').textContent = sub;
    cheer.hidden = false;
    clearTimeout(cheerTimer);
    cheerTimer = setTimeout(function () { cheer.hidden = true; }, kind === 'gift' ? 5000 : 3200);
    if (navigator.vibrate) navigator.vibrate(60);
    if (kind === 'gift' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) confetti();
  }
  cheer.addEventListener('click', function () { cheer.hidden = true; });

  function confetti() {
    var colors = ['#ff5b24', '#ffb703', '#12805c', '#3a86ff', '#ff5d8f'];
    for (var i = 0; i < 40; i++) {
      var bit = document.createElement('i');
      bit.className = 'confetti';
      bit.style.left = Math.random() * 100 + 'vw';
      bit.style.background = colors[i % colors.length];
      bit.style.setProperty('--dx', (Math.random() * 160 - 80) + 'px');
      bit.style.setProperty('--rot', (Math.random() * 900 - 450) + 'deg');
      bit.style.animationDuration = 1.6 + Math.random() * 1.6 + 's';
      bit.style.animationDelay = Math.random() * 0.4 + 's';
      document.body.appendChild(bit);
      setTimeout(function (b) { b.remove(); }, 4000, bit);
    }
  }

  function render(card) {
    document.getElementById('count').textContent = card.stamps + '/' + card.required;
    document.getElementById('count2').textContent = card.stamps + ' of ' + card.required;
    document.getElementById('status').textContent = card.status;
    document.getElementById('bar').style.width = Math.min(100, Math.round(card.stamps / card.required * 100)) + '%';
    document.getElementById('last').textContent = ago(card.lastVisit);
    showReview(card);
    for (var i = 0; i < dots.length; i++) {
      var on = i < card.stamps;
      if (on && shown !== null && i >= shown) pop(dots[i]);
      dots[i].classList.toggle('on', on);
    }
    if (shown !== null) {
      if (card.rewards > rewards) celebrate('gift', 'Reward claimed', 'Enjoy. Your card starts again.');
      else if (card.stamps > shown && card.full) celebrate('gift', 'Reward unlocked', card.reward + '. Show this card to claim it.');
      else if (card.stamps > shown) celebrate('ok', 'Stamp added', card.stamps + ' of ' + card.required + '. ' + card.status + '.');
    }
    shown = card.stamps;
    rewards = card.rewards;
  }

  function pop(el) {
    el.classList.add('pop');
    setTimeout(function () { el.classList.remove('pop'); }, 600);
  }

  function refresh() {
    if (document.hidden) return;
    fetch('/api/cards/' + encodeURIComponent(CARD.id))
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (card) { if (card) render(card); })
      .catch(function () {});
  }

  // Notifications from the browser, for phones without Apple Wallet.
  var notifyBtn = document.getElementById('notify');
  function keyBytes(b64) {
    var raw = atob((b64 + '==='.slice((b64.length + 3) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  function saveSub(sub) {
    return fetch('/api/cards/' + encodeURIComponent(CARD.id) + '/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sub) });
  }
  if (notifyBtn && CARD.pushKey && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && Notification.permission !== 'denied') {
    navigator.serviceWorker.register('/sw.js').then(function (reg) {
      return reg.pushManager.getSubscription().then(function (sub) {
        notifyBtn.hidden = false;
        if (sub && Notification.permission === 'granted') {
          // Already on in this browser: make sure this card has it too.
          saveSub(sub);
          notifyBtn.textContent = 'Notifications are on';
          notifyBtn.disabled = true;
          return;
        }
        notifyBtn.addEventListener('click', function () {
          notifyBtn.disabled = true;
          Notification.requestPermission().then(function (answer) {
            if (answer !== 'granted') throw new Error('blocked');
            return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(CARD.pushKey) });
          }).then(saveSub).then(function () {
            notifyBtn.textContent = 'Notifications are on';
          }).catch(function () {
            notifyBtn.disabled = false;
            notifyBtn.textContent = 'Notifications are blocked on this phone';
          });
        });
      });
    }).catch(function () {});
  }

  // Ask for a review once they have come back at least once, and stop asking after they tap.
  var review = document.getElementById('review');
  function showReview(card) {
    var asked = false;
    try { asked = localStorage.getItem('reviewed-' + CARD.id) === '1'; } catch (e) {}
    if (review) review.hidden = asked || card.visits < 2;
  }
  if (review) document.getElementById('review-go').addEventListener('click', function () {
    try { localStorage.setItem('reviewed-' + CARD.id, '1'); } catch (e) {}
    review.hidden = true;
  });

  // Birthday: asked once, then shown back.
  var bday = document.getElementById('bday');
  if (bday) {
    var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var bform = document.getElementById('bday-form');
    var bhint = document.getElementById('bday-hint');
    var showBday = function (value) {
      if (!value) return;
      var p = value.split('-');
      bhint.textContent = MONTHS[Number(p[0]) - 1] + ' ' + Number(p[1]) + '. Expect a bonus stamp that week.';
      bform.hidden = true;
    };
    showBday(bday.dataset.birthday);
    bform.addEventListener('submit', function (e) {
      e.preventDefault();
      fetch('/api/cards/' + CARD.id + '/birthday', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ month: Number(bform.month.value), day: Number(bform.day.value) }) })
        .then(function (r) { return r.json(); })
        .then(function (data) { if (data.birthday) showBday(data.birthday); else bhint.textContent = data.error || 'Try again.'; })
        .catch(function () {});
    });
  }

  var share = document.getElementById('share');
  if (share) share.addEventListener('click', function () {
    var url = location.origin + share.dataset.url;
    if (navigator.share) { navigator.share({ text: share.dataset.text, url: url }).catch(function () {}); return; }
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(function () { share.textContent = 'Link copied'; });
  });

  var demo = document.getElementById('demo-stamp');
  if (demo) demo.addEventListener('click', function () {
    demo.disabled = true;
    fetch('/api/demo/' + encodeURIComponent(CARD.id) + '/stamp', { method: 'POST' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (card) { if (card) render(card); })
      .catch(function () {})
      .then(function () { demo.disabled = false; });
  });

  refresh();
  setInterval(refresh, 2500);
  document.addEventListener('visibilitychange', refresh);
})();
