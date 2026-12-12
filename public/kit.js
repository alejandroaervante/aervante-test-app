// Shop kit: draws the Instagram story image in the shop's colours and lets the owner save it.
(function () {
  var kit = JSON.parse(document.currentScript.dataset.kit);
  var canvas = document.getElementById('story');
  var ctx = canvas.getContext('2d');
  var W = 1080, H = 1920;
  var display = '"Bricolage Grotesque Variable", "Inter", system-ui, sans-serif';

  function fit(text, weight, size, max) {
    do { ctx.font = weight + ' ' + size + 'px ' + display; size -= 4; } while (ctx.measureText(text).width > max && size > 40);
  }

  function draw(qr) {
    ctx.fillStyle = kit.color;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = kit.text;
    ctx.textAlign = 'center';
    ctx.globalAlpha = 0.7;
    ctx.font = '500 44px ' + display;
    ctx.fillText('LOYALTY CARD', W / 2, 330);
    ctx.globalAlpha = 1;
    fit(kit.name, 700, 130, W - 160);
    ctx.fillText(kit.name, W / 2, 480);
    fit(kit.line, 500, 60, W - 160);
    ctx.globalAlpha = 0.85;
    ctx.fillText(kit.line, W / 2, 590);
    ctx.globalAlpha = 1;
    var box = 640, x = (W - box) / 2, y = 720, r = 56;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + box, y, x + box, y + box, r); ctx.arcTo(x + box, y + box, x, y + box, r);
    ctx.arcTo(x, y + box, x, y, r); ctx.arcTo(x, y, x + box, y, r);
    ctx.fill();
    if (qr) ctx.drawImage(qr, x + 50, y + 50, box - 100, box - 100);
    ctx.fillStyle = kit.text;
    ctx.font = '700 76px ' + display;
    ctx.fillText('Scan to get your card', W / 2, 1520);
    ctx.globalAlpha = 0.7;
    fit(kit.url, 500, 44, W - 160);
    ctx.fillText(kit.url, W / 2, 1600);
    ctx.globalAlpha = 1;
  }

  var img = new Image();
  img.onload = function () { (document.fonts ? document.fonts.ready : Promise.resolve()).then(function () { draw(img); }); };
  img.src = kit.qr;
  draw(null);

  document.getElementById('story-save').addEventListener('click', function () {
    canvas.toBlob(function (blob) {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = kit.file;
      a.click();
    }, 'image/png');
  });
  var copy = document.getElementById('caption-copy');
  copy.addEventListener('click', function () {
    navigator.clipboard.writeText(document.getElementById('caption').value).then(function () { copy.textContent = 'Copied'; });
  });
})();
