/* The phone menu button, on every page. */
(function () {
  var header = document.querySelector('.s26-header');
  var btn = document.querySelector('.s26-menu');
  if (!header || !btn) { return; }
  btn.addEventListener('click', function () {
    var open = !header.classList.contains('open');
    header.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', String(open));
    btn.textContent = open ? 'Close' : 'Menu';
  });
})();
