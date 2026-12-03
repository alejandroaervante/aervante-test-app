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
