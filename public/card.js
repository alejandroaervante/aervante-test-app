// Keeps the web card in step with the shop's scanner, and offers Apple Wallet on Apple devices.
(function () {
  var CARD = JSON.parse(document.currentScript.dataset.card);
  var wallet = document.getElementById('wallet');
  if (wallet && /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent)) wallet.hidden = false;

  var dots = document.getElementById('dots').children;
  var shown = null;

  function render(card) {
    document.getElementById('count').textContent = card.stamps + '/' + card.required;
    document.getElementById('status').textContent = card.status;
    for (var i = 0; i < dots.length; i++) {
      var on = i < card.stamps;
      if (on && shown !== null && i >= shown) pop(dots[i]);
      dots[i].classList.toggle('on', on);
    }
    shown = card.stamps;
  }

  function pop(el) {
    el.classList.add('pop');
    setTimeout(function () { el.classList.remove('pop'); }, 400);
  }

  function refresh() {
    if (document.hidden) return;
    fetch('/api/cards/' + encodeURIComponent(CARD.id))
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (card) { if (card) render(card); })
      .catch(function () {});
  }

  refresh();
  setInterval(refresh, 4000);
  document.addEventListener('visibilitychange', refresh);
})();
