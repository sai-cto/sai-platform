(function () {
  var root = document.getElementById('brmc-root');
  if (!root) return;
  var ADDRESS = "ATTN: Big Red Mailroom\n409 College Avenue\nIthaca, NY 14850";
  var $ = function (id) { return document.getElementById(id); };
  var toastEl = $('brmc-toast'), toastTimer;
  function toast(msg) {
    toastEl.textContent = msg; toastEl.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2200);
  }
  function legacyCopy(text) {
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy') ? resolve() : reject(); } catch (e) { reject(e); }
      document.body.removeChild(ta);
    });
  }
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(function () { return legacyCopy(text); });
    }
    return legacyCopy(text);
  }

  root.querySelectorAll("[data-copy='full']").forEach(function (btn) {
    btn.addEventListener('click', function () {
      copyText(ADDRESS).then(function () {
        root.querySelectorAll("[data-copy='full']").forEach(function (b) {
          b.classList.add('is-copied');
          var l = b.querySelector('.copy-btn__label'); if (l) l.textContent = 'Address copied';
        });
        toast('Copied. Paste it as your shipping address.');
        setTimeout(function () {
          root.querySelectorAll("[data-copy='full']").forEach(function (b) {
            b.classList.remove('is-copied');
            var l = b.querySelector('.copy-btn__label'); if (l) l.textContent = 'Copy address';
          });
        }, 2600);
      }, function () { toast("Couldn't copy automatically. Select the address to copy it."); });
    });
  });
  root.querySelectorAll('[data-copy-text]').forEach(function (chip) {
    chip.addEventListener('click', function () {
      var t = chip.getAttribute('data-copy-text');
      copyText(t).then(function () {
        chip.classList.add('is-copied'); toast('Copied “' + t + '”');
        setTimeout(function () { chip.classList.remove('is-copied'); }, 1600);
      });
    });
  });

  var dock = root.querySelector('.dock'), label = $('ship-to');
  function onScroll() { if (label && dock) dock.classList.toggle('show', label.getBoundingClientRect().bottom < 0); }
  window.addEventListener('scroll', onScroll, { passive: true }); onScroll();

  var els = root.querySelectorAll('.reveal, .band');
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); } });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    els.forEach(function (el) { io.observe(el); });
  } else { els.forEach(function (el) { el.classList.add('is-in'); }); }

  var form = $('brmc-form'), priceEl = $('brmc-sumPrice'), addBtn = $('brmc-add'), note = $('brmc-note');
  var baseNote = note.textContent;
  function setDD(el, val, emptyText, ok) {
    if (val) { el.textContent = val; el.className = ok ? 'ok' : ''; } else { el.textContent = emptyText; el.className = 'muted'; }
  }
  function sizeInput() { return form.querySelector('input[name=size]:checked'); }
  function update() {
    var size = sizeInput();
    $('brmc-sumSize').textContent = size.value;
    var newPrice = size.getAttribute('data-price');
    if (priceEl.textContent !== newPrice) {
      priceEl.textContent = newPrice; priceEl.classList.add('bump');
      setTimeout(function () { priceEl.classList.remove('bump'); }, 250);
    }
    var carrier = $('brmc-carrier').value, tracking = $('brmc-tracking').value.trim();
    setDD($('brmc-sumTrack'), tracking ? (carrier ? carrier + ' · ' : '') + tracking : '', 'Not added yet');
    var dorm = $('brmc-dorm').value.trim(), room = $('brmc-room').value.trim();
    setDD($('brmc-sumDorm'), dorm ? dorm + (room ? ', room ' + room : '') : '', 'Not added yet');
    var w = $('brmc-waiver').checked;
    setDD($('brmc-sumWaiver'), w ? 'Accepted' : '', 'Not accepted', true);
    var ready = carrier && tracking && dorm && room && w;
    addBtn.disabled = !ready;
    addBtn.textContent = ready ? 'Add to cart · ' + newPrice : 'Add to cart';
    if (!ready) note.textContent = baseNote;
  }
  form.addEventListener('submit', function (e) { e.preventDefault(); });
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  update();

  addBtn.addEventListener('click', function () {
    var size = sizeInput();
    var variantId = parseInt(size.getAttribute('data-variant'), 10);
    if (!variantId) { note.textContent = 'This size is not available right now. Please contact us.'; return; }
    var props = {
      'Package size': size.value + ' — ' + size.getAttribute('data-dim'),
      'Carrier': $('brmc-carrier').value,
      'Tracking number': $('brmc-tracking').value.trim(),
      'Dorm / building': $('brmc-dorm').value.trim(),
      'Room number': $('brmc-room').value.trim(),
      'Waiver agreed': 'Yes'
    };
    addBtn.disabled = true; addBtn.textContent = 'Adding…';
    fetch('/cart/add.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ id: variantId, quantity: 1, properties: props })
    })
    .then(function (r) { return r.json(); })
    .then(function (data) {
      if (data.status) { update(); note.textContent = data.description || 'Could not add to cart. Please try again.'; }
      else { window.location.href = '/checkout'; }
    })
    .catch(function () { update(); note.textContent = 'Something went wrong. Please try again.'; });
  });
})();
