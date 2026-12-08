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
    document.getElementById('card-reward').textContent = form.reward.value.trim() || 'Free visit';
    document.getElementById('count').textContent = filled + '/' + total;
    card.style.setProperty('--card', form.color.value);
    card.style.setProperty('--on', readable(form.color.value));
    card.style.setProperty('--cols', total <= 6 ? total : Math.ceil(total / 2));
    while (dots.children.length > total) dots.lastChild.remove();
    while (dots.children.length < total) dots.appendChild(document.createElement('span'));
    for (var i = 0; i < total; i++) dots.children[i].className = 'dot' + (i < filled ? ' on' : '');
  }

  // Picking a kind of business swaps the artwork, and the reward too unless they wrote their own.
  var rewardTouched = false;
  form.reward.addEventListener('input', function () { rewardTouched = true; });
  form.addEventListener('change', function (e) {
    if (e.target.name !== 'kind') return;
    card.dataset.kind = e.target.value;
    if (!rewardTouched) form.reward.value = e.target.dataset.reward;
  });

  form.addEventListener('input', update);
  form.addEventListener('change', update);
  update();
})();

// Demo: plays each step on a small phone, on a loop, while it is on screen.
(function () {
  var still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Runs a list of [delay, fn] steps in order, then starts again while visible.
  function loop(phone, build) {
    var timers = [], visible = false;
    function run() {
      timers.forEach(clearTimeout); timers = [];
      var t = 0;
      build().forEach(function (step) { t += step[0]; timers.push(setTimeout(step[1], t)); });
      timers.push(setTimeout(function () { if (visible) run(); }, t + 400));
    }
    if (!('IntersectionObserver' in window)) { visible = true; return run(); }
    new IntersectionObserver(function (entries) {
      var now = entries[0].isIntersecting;
      if (now && !visible) { visible = true; run(); }
      visible = now;
    }, { threshold: 0.3 }).observe(phone);
  }

  function type(field, text, steps) {
    steps.push([350, function () { field.classList.add('typing'); }]);
    text.split('').forEach(function (ch, i) {
      steps.push([i ? 85 : 250, function () { field.textContent = text.slice(0, i + 1); }]);
    });
    steps.push([300, function () { field.classList.remove('typing'); }]);
  }

  var join = document.querySelector('[data-demo="join"]');
  if (join) {
    var name = join.querySelector('[data-name]'), phone = join.querySelector('[data-phone]'), go = join.querySelector('[data-go]');
    if (still) {
      join.classList.add('done');
    } else {
      loop(join, function () {
        var steps = [[0, function () { join.classList.remove('done'); name.textContent = ''; phone.textContent = ''; }]];
        steps.push([700, function () {}]);
        type(name, 'Alex', steps);
        type(phone, '555 010 0123', steps);
        steps.push([350, function () { go.classList.add('press'); }]);
        steps.push([220, function () { go.classList.remove('press'); }]);
        steps.push([250, function () { join.classList.add('done'); }]);
        steps.push([4200, function () {}]);
        return steps;
      });
    }
  }

  var scan = document.querySelector('[data-demo="scan"]');
  if (scan) {
    var big = scan.querySelector('[data-big]'), ok = scan.querySelector('[data-ok]');
    var left = scan.querySelector('[data-left]'), redeem = scan.querySelector('[data-redeem]');
    var show = function (n, note) {
      var togo = 5 - n;
      big.textContent = n + ' / 5';
      ok.textContent = note;
      left.textContent = togo ? togo + ' more visit' + (togo > 1 ? 's' : '') + ' to go' : 'Reward ready: Free cut';
      scan.classList.toggle('full', !togo);
      big.classList.remove('bump'); void big.offsetWidth; big.classList.add('bump');
    };
    if (still) {
      show(3, 'Stamp added');
      scan.classList.add('aim', 'hit');
    } else {
      loop(scan, function () {
        var steps = [[0, function () { scan.classList.remove('aim', 'hit', 'full'); }]];
        [3, 4, 5].forEach(function (n) {
          steps.push([900, function () { scan.classList.add('aim'); }]);
          steps.push([1150, function () { show(n, 'Stamp added'); scan.classList.add('hit'); }]);
          steps.push([1500, function () { scan.classList.remove('aim'); }]);
        });
        steps.push([900, function () { redeem.classList.add('press'); }]);
        steps.push([220, function () { redeem.classList.remove('press'); show(0, 'Reward redeemed'); left.textContent = 'Card starts again'; }]);
        steps.push([2600, function () {}]);
        return steps;
      });
    }
  }
})();
