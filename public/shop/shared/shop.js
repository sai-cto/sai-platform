/* Small helpers for both shops' pages: the product page's choices, the quantity buttons, the menus. */
(function () {
  document.querySelectorAll('[data-stepper]').forEach(function (box) {
    var input = box.querySelector('input');
    box.addEventListener('click', function (e) {
      var step = Number(e.target.getAttribute('data-step'));
      if (step) input.value = Math.min(20, Math.max(1, (Number(input.value) || 1) + step));
    });
  });

  var form = document.querySelector('form[data-product]');
  if (form) {
    var variants = JSON.parse(form.getAttribute('data-product'));
    form.addEventListener('change', function () {
      var chosen = [].map.call(form.querySelectorAll('input[type=radio]:checked'), function (i) { return i.value; });
      var found = variants.filter(function (v) { return v.options.every(function (o, i) { return o === chosen[i]; }); })[0];
      if (!found) return;
      form.querySelector('input[name=id]').value = found.id;
      document.querySelectorAll('[data-price]').forEach(function (el) { el.textContent = found.price; });
    });
  }

  var pics = document.querySelector('.pd-pics'), at = document.querySelector('[data-slide-at]');
  if (pics && at) {
    var step = function () { return pics.scrollWidth / pics.children.length; };
    document.querySelectorAll('[data-slide]').forEach(function (b) { b.addEventListener('click', function () { pics.scrollBy({ left: Number(b.getAttribute('data-slide')) * step(), behavior: 'smooth' }); }); });
    pics.addEventListener('scroll', function () { at.textContent = Math.round(pics.scrollLeft / step()) + 1 + '/' + pics.children.length; }, { passive: true });
  }

  var menus = document.querySelectorAll('.hd details');
  menus.forEach(function (menu) {
    menu.addEventListener('toggle', function () {
      if (!menu.open) return;
      menus.forEach(function (other) { if (other !== menu) other.open = false; });
      var first = menu.querySelector('input');
      if (first) first.focus();
    });
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') menus.forEach(function (m) { m.open = false; }); });
})();
