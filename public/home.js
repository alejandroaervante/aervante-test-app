// Live preview: the sample card follows the form as the owner types.
(function () {
  var form = document.querySelector('form');
  var card = document.getElementById('card');
  var dots = document.getElementById('dots');

  function readable(hex) {
    var r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
    return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#111111' : '#ffffff';
  }

  function update() {
    var total = Math.min(12, Math.max(3, parseInt(form.stamps.value, 10) || 8));
    var filled = Math.min(3, total - 1);
    document.getElementById('card-name').textContent = form.name.value.trim() || 'Your business';
    document.getElementById('card-reward').textContent = form.reward.value.trim() || 'Your reward';
    document.getElementById('count').textContent = filled + '/' + total;
    card.style.setProperty('--card', form.color.value);
    card.style.setProperty('--on', readable(form.color.value));
    card.style.setProperty('--cols', total <= 6 ? total : Math.ceil(total / 2));
    while (dots.children.length > total) dots.lastChild.remove();
    while (dots.children.length < total) dots.appendChild(document.createElement('span'));
    for (var i = 0; i < total; i++) dots.children[i].className = 'dot' + (i < filled ? ' on' : '');
  }

  form.addEventListener('input', update);
  form.addEventListener('change', update);
  update();
})();

// Demo: plays the three steps on the phone, on a loop, while it is on screen.
(function () {
  var demo = document.getElementById('demo');
  if (!demo) return;
  var dots = document.getElementById('demo-dots').children;
  var count = document.getElementById('demo-count');
  var status = document.getElementById('demo-status');
  var note = document.getElementById('demo-note');
  var total = dots.length, timer = null, visible = false;

  function show(n) {
    for (var i = 0; i < total; i++) dots[i].className = 'dot' + (i < n ? ' on' : '');
    count.textContent = n + '/' + total;
  }
  function notify(text) {
    note.textContent = text;
    demo.classList.add('notify');
  }
  function stamp(n) {
    var togo = total - n;
    return function () {
      demo.classList.add('scanning');
      later(650, function () {
        show(n);
        dots[n - 1].classList.add('pop');
        status.textContent = togo ? togo + ' more visit' + (togo > 1 ? 's' : '') + ' to go' : 'Free cut earned';
        notify(togo ? 'Stamp added. ' + status.textContent + '.' : 'Your card is full. Free cut earned.');
      });
      later(900, function () { dots[n - 1].classList.remove('pop'); });
      later(1150, function () { demo.classList.remove('scanning'); });
      later(togo ? 1900 : 3200, function () { demo.classList.remove('notify'); });
    };
  }

  var queue = [];
  function later(ms, fn) { queue.push(setTimeout(fn, ms)); }

  function run() {
    var t = 0;
    function at(ms, fn) { t += ms; later(t, fn); }
    queue.forEach(clearTimeout); queue = [];
    demo.classList.remove('notify', 'scanning');
    demo.dataset.step = '1';
    show(0);
    status.textContent = 'Added to Wallet';
    at(2600, function () { demo.dataset.step = '2'; });
    at(2400, function () { demo.dataset.step = '3'; });
    for (var n = 1; n <= total; n++) at(n === 1 ? 300 : 2300, stamp(n));
    at(4600, function () { if (visible) run(); });
  }

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    demo.dataset.step = '3';
    show(3);
    status.textContent = '2 more visits to go';
    return;
  }
  if (!('IntersectionObserver' in window)) { visible = true; return run(); }
  new IntersectionObserver(function (entries) {
    var now = entries[0].isIntersecting;
    if (now && !visible) { visible = true; run(); }
    visible = now;
  }, { threshold: 0.25 }).observe(demo);
})();
