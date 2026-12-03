// Staff scanner: reads a client's QR code with the camera and adds a stamp.
(function () {
  var shop = window.SHOP;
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
      if (r.status === 401) { location.reload(); throw new Error('Signed out'); }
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
    else if (action === 'redeem' && data.changed) note = el('p', 'Reward redeemed: ' + shop.reward, 'ok');
    else if (action === 'unstamp' && data.changed) note = el('p', 'Last stamp removed', 'warn');
    else note = el('p', 'Nothing to change', 'warn');

    var actions = el('div', null, 'actions');
    if (card.full) {
      actions.append(button('Redeem ' + shop.reward.toLowerCase(), 'wide', function () { act('redeem', card.id); }));
    }
    if (action === 'stamp' && data.changed) {
      actions.append(button('Undo stamp', 'secondary wide', function () { act('unstamp', card.id); }));
    }
    result.hidden = false;
    result.replaceChildren(el('h3', card.name), el('div', card.stamps + ' / ' + card.required, 'big'), note, el('p', card.status, 'hint'), actions);
    if (navigator.vibrate) navigator.vibrate(60);
  }

  // ---- Camera ----

  function tick() {
    if (video.readyState === video.HAVE_ENOUGH_DATA && !busy) {
      var size = Math.min(video.videoWidth, video.videoHeight, 640);
      canvas.width = canvas.height = size;
      var ctx = canvas.getContext('2d', { willReadFrequently: true });
      var sx = (video.videoWidth - size) / 2;
      var sy = (video.videoHeight - size) / 2;
      ctx.drawImage(video, sx, sy, size, size, 0, 0, size, size);
      var code = window.jsQR(ctx.getImageData(0, 0, size, size).data, size, size, { inversionAttempts: 'dontInvert' });
      var now = Date.now();
      // Ignore the same card for a few seconds so one visit is one stamp.
      if (code && code.data && (code.data !== lastCode || now - lastAt > 6000)) {
        lastCode = code.data;
        lastAt = now;
        act('stamp', code.data);
      }
    }
    setTimeout(tick, 160);
  }

  startBtn.addEventListener('click', function () {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      hint.textContent = 'This browser cannot use the camera. Find the client by name below.';
      return;
    }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }).then(function (stream) {
      video.srcObject = stream;
      startBtn.hidden = true;
      return video.play();
    }).then(tick).catch(function () {
      hint.textContent = 'Camera access was blocked. Allow it in your browser settings, or find the client by name below.';
    });
  });

  // ---- Client list ----

  function loadClients() {
    fetch('/api/s/' + shop.slug + '/clients?q=' + encodeURIComponent(search.value))
      .then(function (r) { return r.ok ? r.json() : { clients: [] }; })
      .then(function (data) {
        setStats(data.stats);
        if (data.clients.length === 0) {
          list.replaceChildren(el('li', search.value ? 'No clients match.' : 'No clients yet. Print the QR poster to get started.', 'hint'));
          return;
        }
        list.replaceChildren.apply(list, data.clients.map(function (c) {
          var li = el('li');
          var info = el('span', c.name);
          info.append(el('small', c.phone + ' · ' + c.stamps + '/' + shop.required + ' stamps'));
          var full = c.stamps >= shop.required;
          li.append(info, button(full ? 'Redeem' : '+1 stamp', full ? '' : 'secondary', function () { act(full ? 'redeem' : 'stamp', c.id); }));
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
