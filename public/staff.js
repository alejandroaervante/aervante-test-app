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
      result.hidden = false;
      result.replaceChildren(el('p', err.message, 'warn'));
    }).then(function () { busy = false; });
  }

  function show(action, data) {
    var card = data.card;
    var note;
    if (action === 'stamp' && data.changed) note = el('p', 'Stamp added', 'ok');
    else if (action === 'stamp') note = el('p', 'Card is full. Redeem the reward first.', 'warn');
    else if (action === 'redeem' && data.changed) note = el('p', 'Reward redeemed', 'ok');
    else if (action === 'unstamp' && data.changed) note = el('p', 'Last stamp removed', 'warn');
    else note = el('p', 'Nothing to change', 'warn');

    var actions = el('div', null, 'actions');
    if (card.full) {
      actions.append(button('Redeem reward', '', function () { act('redeem', card.id); }));
    }
    if (action === 'stamp' && data.changed) {
      actions.append(button('Undo stamp', 'secondary', function () { act('unstamp', card.id); }));
    }
    result.hidden = false;
    result.replaceChildren(el('h3', card.name), el('div', card.stamps + ' / ' + card.required, 'big'), note, el('p', card.status, 'hint'), actions);
    if (navigator.vibrate) navigator.vibrate(60);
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
      hint.textContent = 'This browser cannot use the camera. Find the client by name below.';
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
      hint.textContent = 'Camera access was blocked. Allow it in your browser settings, or find the client by name below.';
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
          list.replaceChildren(el('li', search.value ? 'No clients match.' : 'No clients yet. Send someone your link to get your first.', 'hint'));
          return;
        }
        list.replaceChildren.apply(list, data.clients.map(function (c) {
          var li = el('li');
          var info = el('span', c.name);
          info.append(el('small', c.stamps + '/' + shop.required + ' · ' + c.phone));
          var full = c.stamps >= shop.required;
          var go = button(full ? 'Redeem' : '+1 stamp', full ? '' : 'secondary', function () { act(full ? 'redeem' : 'stamp', c.id); });
          go.setAttribute('aria-label', (full ? 'Redeem reward for ' : 'Add a stamp for ') + c.name);
          // Opens a text to this client with their own card link, for a new phone or a lost link.
          var send = el('a', 'Text card', 'linklike');
          send.href = smsHref(c.phone, c.name + ", here's your " + shop.name + ' loyalty card: ' + location.origin + '/c/' + c.id);
          send.setAttribute('aria-label', 'Text ' + c.name + ' their card');
          li.append(info, send, go);
          return li;
        }));
      }).catch(function () {});
  }

  var timer;
  search.addEventListener('input', function () {
    clearTimeout(timer);
    timer = setTimeout(loadClients, 200);
  });
  loadClients();
})();
