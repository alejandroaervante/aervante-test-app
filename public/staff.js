// Staff scanner: reads a client's QR code with the camera and adds a stamp.
(function () {
  var shop = JSON.parse(document.currentScript.dataset.shop);
  var video = document.getElementById('video');
  var startBtn = document.getElementById('start');
  var hint = document.getElementById('scan-hint');
  var result = document.getElementById('result');
  var search = document.getElementById('search');
  var list = document.getElementById('clients');
  var canvas = document.createElement('canvas');
  var lastCode = '';
  var lastAt = 0;
  var busy = false;

  function el(tag, text, cls) {
    var node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }

  function api(action, card) {
    return fetch('/api/s/' + shop.slug + '/' + action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ card: card }),
    }).then(function (r) {
      if (r.status === 401 || r.status === 402) { location.reload(); throw new Error('Signed out'); }
      return r.json().then(function (data) {
        if (!r.ok) throw new Error(data.error || 'Something went wrong.');
        return data;
      });
    });
  }

  function setStats(stats) {
    if (!stats) return;
    document.getElementById('stat-members').textContent = stats.members;
    document.getElementById('stat-visits').textContent = stats.visits;
    document.getElementById('stat-rewards').textContent = stats.rewards;
  }

  function button(label, cls, onClick) {
    var b = el('button', label, cls);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  function act(action, cardId) {
    if (busy) return;
    busy = true;
    api(action, cardId).then(function (data) {
      setStats(data.stats);
      show(action, data);
      loadClients();
    }).catch(function (err) {
      if (err.message === 'Signed out') return;
      sheet([el('div', null, 'seal warn'), el('p', "Couldn't do that", 'sheet-note'), el('p', err.message, 'sheet-who'), doneRow([])]);
    }).then(function () { busy = false; });
  }

  // ---- Result sheet: slides up after every scan or tap, and says exactly what happened ----

  var closeTimer;
  function closeSheet() { clearTimeout(closeTimer); result.hidden = true; result.replaceChildren(); }
  result.addEventListener('click', function (e) { if (e.target === result) closeSheet(); });

  function sheet(children, autoClose) {
    var box = el('div', null, 'sheet-card');
    box.append.apply(box, children);
    result.replaceChildren(box);
    result.hidden = false;
    clearTimeout(closeTimer);
    if (autoClose) closeTimer = setTimeout(closeSheet, autoClose);
  }

  function doneRow(extra) {
    var actions = el('div', null, 'actions');
    var row = el('div', null, extra.length ? 'row' : '');
    extra.forEach(function (b) { row.append(b); });
    row.append(button('Done', extra.length ? '' : 'secondary', closeSheet));
    actions.append(row);
    return actions;
  }

  // The client's card as it looks now, with the newest stamp landing.
  function miniCard(card, fresh) {
    var face = el('div', null, 'card');
    face.style.setProperty('--card', shop.color);
    face.style.setProperty('--on', shop.on);
    face.style.setProperty('--cols', card.required <= 6 ? card.required : Math.ceil(card.required / 2));
    var top = el('div', null, 'card-row');
    top.append(el('span', card.name, 'card-name'), el('span', card.stamps + '/' + card.required, 'card-count'));
    var dots = el('div', null, 'dots');
    for (var i = 0; i < card.required; i++) {
      dots.append(el('span', null, 'dot' + (i < card.stamps ? ' on' : '') + (fresh && i === card.stamps - 1 ? ' pop' : '')));
    }
    face.append(top, dots);
    return face;
  }

  function show(action, data) {
    var card = data.card;
    var stamped = action === 'stamp' && data.changed;
    var note, seal = 'seal';
    if (stamped && card.full) { note = 'Card complete'; seal = 'seal gift'; }
    else if (stamped) note = 'Stamp added';
    else if (action === 'stamp') { note = 'Card is full'; seal = 'seal warn'; }
    else if (action === 'redeem' && data.changed) { note = 'Reward redeemed'; seal = 'seal gift'; }
    else if (action === 'unstamp' && data.changed) { note = 'Stamp removed'; seal = 'seal warn'; }
    else { note = 'Nothing to change'; seal = 'seal warn'; }

    var status = card.status;
    if (data.bonus) status = data.bonus + '. ' + status + '.';
    if (action === 'redeem' && data.changed) status = card.name + ' gets: ' + shop.reward + '. Card starts again.';
    else if (action === 'stamp' && !data.changed) status = 'Redeem the reward first.';

    var actions = el('div', null, 'actions');
    if (card.full) actions.append(button('Redeem reward', '', function () { act('redeem', card.id); }));
    var extra = [];
    if (stamped) extra.push(button('Undo', 'secondary', function () { act('unstamp', card.id); }));
    actions.append(doneRow(extra).firstChild);

    sheet([el('div', null, seal), el('p', note, 'sheet-note'), miniCard(card, stamped), el('p', status, 'sheet-status'), actions], stamped && !card.full ? 6000 : 0);
    if (navigator.vibrate) navigator.vibrate(stamped && card.full ? [60, 60, 120] : 60);
  }

  // ---- Camera ----

  var scanning = false;
  var defaultHint = hint.textContent;

  function tick() {
    if (!scanning) return;
    if (video.readyState === video.HAVE_ENOUGH_DATA && !busy) {
      var size = Math.min(video.videoWidth, video.videoHeight, 640);
      canvas.width = canvas.height = size;
      var ctx = canvas.getContext('2d', { willReadFrequently: true });
      var sx = (video.videoWidth - size) / 2;
      var sy = (video.videoHeight - size) / 2;
      ctx.drawImage(video, sx, sy, size, size, 0, 0, size, size);
      var code = window.jsQR(ctx.getImageData(0, 0, size, size).data, size, size, { inversionAttempts: 'dontInvert' });
      var now = Date.now();
      // One visit is one stamp: the same card must be out of view for a few seconds before it counts again.
      if (code && code.data) {
        var fresh = code.data !== lastCode || now - lastAt > 6000;
        lastCode = code.data;
        lastAt = now;
        if (fresh) act('stamp', code.data);
      }
    }
    setTimeout(tick, 160);
  }

  var stopBtn = document.getElementById('stop');

  function stopScanning() {
    scanning = false;
    if (video.srcObject) video.srcObject.getTracks().forEach(function (track) { track.stop(); });
    video.srcObject = null;
    startBtn.hidden = false;
    startBtn.disabled = false;
    stopBtn.hidden = true;
  }

  startBtn.addEventListener('click', function () {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      hint.textContent = 'No camera here. Search by name below.';
      return;
    }
    // Off until the camera answers, so a second tap cannot open a second camera stream.
    startBtn.disabled = true;
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }).then(function (stream) {
      hint.textContent = defaultHint;
      video.srcObject = stream;
      startBtn.hidden = true;
      stopBtn.hidden = false;
      scanning = true;
      return video.play();
    }).then(tick).catch(function () {
      stopScanning();
      hint.textContent = 'Camera blocked. Allow it in settings, or search by name below.';
    });
  });

  stopBtn.addEventListener('click', stopScanning);
  // Let go of the camera straight away when leaving the page.
  window.addEventListener('pagehide', stopScanning);

  // ---- Sending links ----

  // A link that opens the phone's Messages app with the text already written.
  // iPhones want "&body=", Android wants "?body=".
  function smsHref(phone, text) {
    var apple = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);
    return 'sms:' + (phone || '') + (apple ? '&' : '?') + 'body=' + encodeURIComponent(text);
  }

  // Copies only the link, and says so on the button.
  function copyButton(btn, url) {
    if (!btn) return;
    var label = btn.textContent;
    btn.addEventListener('click', function () {
      var show = function (text) {
        btn.textContent = text;
        setTimeout(function () { btn.textContent = label; }, 2200);
      };
      // Last resort: show the link itself so it can be copied by hand.
      var showLink = function () { btn.textContent = url.replace(/^https?:\/\//, ''); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(function () { show('Copied'); }, showLink);
      } else {
        showLink();
      }
    });
  }

  var joinText = "Here's your " + shop.name + ' loyalty card. Tap the link to add it to your phone: ' + shop.joinUrl;
  var textJoin = document.getElementById('text-join');
  if (textJoin) textJoin.href = smsHref('', joinText);
  copyButton(document.getElementById('copy-join'), shop.joinUrl);

  Array.prototype.forEach.call(document.querySelectorAll('.text-member'), function (link) {
    link.href = smsHref('', link.dataset.name + ', this is your link to stamp cards at ' + shop.name + '. Open it on your phone and keep it to yourself: ' + link.dataset.url);
  });
  Array.prototype.forEach.call(document.querySelectorAll('.copy-member'), function (btn) {
    copyButton(btn, btn.dataset.url);
  });

  // ---- Client list ----

  function loadClients() {
    var asked = search.value;
    fetch('/api/s/' + shop.slug + '/clients?q=' + encodeURIComponent(asked))
      .then(function (r) {
        // Signed out (or removed from the team): show the sign-in page instead of an empty list.
        if (r.status === 401 || r.status === 402) { location.reload(); throw new Error('Signed out'); }
        return r.ok ? r.json() : { clients: [] };
      })
      .then(function (data) {
        // A slower, older search must not overwrite a newer one.
        if (asked !== search.value) return;
        setStats(data.stats);
        if (data.clients.length === 0) {
          list.replaceChildren(el('li', search.value ? 'No clients match.' : 'No clients yet.', 'hint'));
          return;
        }
        list.replaceChildren.apply(list, data.clients.map(function (c) {
          var li = el('li');
          var info = el('span', c.name);
          info.append(el('small', c.stamps + '/' + shop.required + ' · ' + c.phone));
          var mini = el('span', null, 'mini');
          var fill = el('i');
          fill.style.width = Math.min(100, Math.round(c.stamps / shop.required * 100)) + '%';
          mini.append(fill);
          info.append(mini);
          li.append(el('span', (c.name || '?').trim().charAt(0).toUpperCase(), 'avatar'));
          var full = c.stamps >= shop.required;
          var go = button(full ? 'Redeem' : '+1 stamp', full ? '' : 'secondary', function () { act(full ? 'redeem' : 'stamp', c.id); });
          go.setAttribute('aria-label', (full ? 'Redeem reward for ' : 'Add a stamp for ') + c.name);
          // Opens a text to this client with their own card link, for a new phone or a lost link.
          var send = el('a', 'Text card', 'linklike');
          send.href = smsHref(c.phone, c.name + ", here's your " + shop.name + ' loyalty card: ' + location.origin + '/c/' + c.id);
          send.setAttribute('aria-label', 'Text ' + c.name + ' their card');
          info.append(send);
          li.append(info, go);
          return li;
        }));
      }).catch(function () {});
  }

  // ---- Regulars and clients slipping away ----

  function days(at) { return Math.max(1, Math.round((Date.now() - at) / 86400000)); }
  function person(c, note) {
    var li = el('li');
    li.append(el('span', (c.name || '?').trim().charAt(0).toUpperCase(), 'avatar'));
    var info = el('span', c.name);
    info.append(el('small', note));
    li.append(info);
    return li;
  }
  function loadInsights() {
    var box = document.getElementById('insights');
    if (!box) return;
    fetch('/api/s/' + shop.slug + '/insights').then(function (r) { return r.ok ? r.json() : null; }).then(function (data) {
      if (!data || !data.top.length) return;
      box.hidden = false;
      document.getElementById('clients-title').hidden = true;
      var slip = document.getElementById('slipping');
      slip.replaceChildren.apply(slip, data.slipping.length ? data.slipping.map(function (c) {
        var li = person(c, c.visits + ' visits · last seen ' + days(c.last) + ' days ago');
        if (c.nudged) li.append(el('small', 'Nudged', 'done'));
        else if (c.reachable) {
          var go = button('Nudge', 'secondary', function () {
            go.disabled = true;
            api('nudge', c.id).then(function () { go.replaceWith(el('small', 'Sent', 'done')); }).catch(function (err) { go.replaceWith(el('small', err.message, 'done')); });
          });
          li.append(go);
        } else {
          var text = el('a', 'Text', 'btn secondary');
          text.href = smsHref(c.phone, c.name + ', we miss you at ' + shop.name + '. Come see us this week.');
          li.append(text);
        }
        return li;
      }) : [el('li', 'Nobody is overdue. Nice.', 'hint')]);
      var top = document.getElementById('top');
      top.replaceChildren.apply(top, data.top.map(function (c, i) {
        return person(c, '#' + (i + 1) + ' · ' + c.visits + ' visits · about $' + (c.visits * data.price).toLocaleString('en-US'));
      }));
    }).catch(function () {});
  }
  loadInsights();

  var tz = document.getElementById('tz');
  if (tz) { try { tz.value = Intl.DateTimeFormat().resolvedOptions().timeZone || tz.value; } catch (e) {} }

  // ---- Tabs ----

  var page = document.getElementById('staff');
  var tabs = document.getElementById('tabs');
  function go(tab) {
    if (!tabs.querySelector('[data-go="' + tab + '"]')) tab = 'scan';
    page.dataset.tab = tab;
    Array.prototype.forEach.call(tabs.children, function (b) { b.classList.toggle('on', b.dataset.go === tab); });
    if (tab !== 'scan') stopScanning();
  }
  page.classList.add('js');
  tabs.hidden = false;
  tabs.addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (b) { go(b.dataset.go); window.scrollTo(0, 0); }
  });
  // Saving a setting comes back to "#reminders" or "#team": stay on Settings.
  go(/^#(reminders|team|grow|blast)$/.test(location.hash) ? 'settings' : 'scan');

  var blast = document.getElementById('blast-form');
  if (blast) blast.addEventListener('submit', function (e) {
    if (!window.confirm('Send this to every client now?')) e.preventDefault();
  });

  var timer;
  search.addEventListener('input', function () {
    clearTimeout(timer);
    timer = setTimeout(loadClients, 200);
  });
  loadClients();
})();
