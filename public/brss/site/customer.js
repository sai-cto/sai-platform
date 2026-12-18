/*
 * The customer pages (order forms, order details, sign-up, settings).
 *
 * As on the old site, a button sends the form in the background and the server answers with the
 * redrawn part of the page. What the server may answer:
 *   { html }      the whole region ([data-region]) redrawn
 *   { parts }     only these pieces redrawn: selector -> html (so a card being typed is not lost)
 *   { redirect }  go to another page
 *   { card }      the form is fine: hand the typed card to the card processor, then send "place"
 * Card numbers are typed in the processor's own fields and never reach this site.
 */
(function ($$) {
  'use strict';

  var loader = $$({}).statusLoader();
  var busy = false;

  function regionOf(el) { return el.closest('[data-region]'); }

  function errorHtml(text) {
    var cell = document.createElement('div');
    cell.textContent = text;
    return '<div class="message errorM3" role="alert"><table border="0" cellpadding="0" cellspacing="0" class="messageTable" style="padding:0px;margin:0px;"><tbody><tr valign="top"><td></td><td class="messageCell"><div class="messageText"><span><h4>Error:</h4></span>' + cell.innerHTML + '<br /></div></td></tr></tbody></table></div>';
  }

  function showMessages(region, html) {
    var box = region.querySelector('.page-messages');
    if (!box) { return; }
    box.innerHTML = html;
    $$('.alert-overlay').remove();
    $$(box).find('.message.errorM3, .message.confirmM3').orderAlert();
    var first = box.querySelector('.message');
    if (first) {
      var top = first.getBoundingClientRect().top;
      if (top < 60 || top > window.innerHeight - 60) { $$.scrollTo(first, 400, { offset: { top: -80 } }); }
    }
    if (box.textContent.indexOf('You must accept the payment terms') > -1) { markTerms(region); }
  }

  function markTerms(region) {
    var terms = region.querySelector('[data-payment-terms]');
    if (!terms) { return; }
    $$(terms).css({ 'outline': '3px solid #B31B1B', 'outline-offset': '6px' });
    setTimeout(function () { terms.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 150);
    $$(terms).find('input:checkbox').one('change', function () { $$(terms).css('outline', 'none'); });
  }

  /* ---- sending ---- */

  function send(region, action, extra) {
    if (busy) { return; }
    var form = region.querySelector('form');
    var data = new URLSearchParams(new FormData(form));
    data.set('action', action);
    Object.keys(extra || {}).forEach(function (name) { data.set(name, extra[name]); });
    busy = true;
    loader.showLoader();
    fetch(form.getAttribute('action') || location.href, { method: 'POST', body: data, credentials: 'same-origin', headers: { 'X-Site-Form': '1' } })
      .then(function (response) {
        if (!response.ok && response.headers.get('content-type') !== 'application/json') { throw new Error('HTTP ' + response.status); }
        return response.json();
      })
      .then(function (answer) { done(); take(region, answer); })
      .catch(function () {
        done();
        showMessages(region, errorHtml('Something went wrong. Please check your connection and try again, or call us at (607) 524-3130.'));
      });
  }

  function done() { busy = false; loader.hideLoader(); }

  function take(region, answer) {
    if (answer.redirect) {
      window.onbeforeunload = null;
      location.href = answer.redirect;
      return;
    }
    if (answer.html !== undefined) {
      region.innerHTML = answer.html;
      setUp(region);
      return;
    }
    Object.keys(answer.parts || {}).forEach(function (selector) {
      if (selector === '.page-messages') { return; }
      var part = region.querySelector(selector);
      if (part) { part.innerHTML = answer.parts[selector]; }
    });
    if (answer.parts && answer.parts['.page-messages'] !== undefined) { showMessages(region, answer.parts['.page-messages']); }
    /* a refused card: the next try is a new one */
    if (answer.key) { var key = region.querySelector('input[name="key"]'); if (key) { key.value = answer.key; } }
    if (answer.card) { typedCard(region, answer.card); }
  }

  document.addEventListener('click', function (event) {
    var button = event.target.closest && event.target.closest('[data-action]');
    if (!button) { return; }
    event.preventDefault();
    var region = regionOf(button);
    if (!region) { return; }
    if (button.getAttribute('data-confirm') && !window.confirm(button.getAttribute('data-confirm'))) { return; }
    send(region, button.getAttribute('data-action'), button.getAttribute('data-arg') ? { arg: button.getAttribute('data-arg') } : {});
  });

  /* Enter in a field does what the form's main button does */
  document.addEventListener('submit', function (event) {
    var region = regionOf(event.target);
    if (!region) { return; }
    event.preventDefault();
    var main = region.querySelector('.order-section.expanded [data-action="next"]') || region.querySelector('form [data-main]');
    if (main) { main.click(); }
  });

  document.addEventListener('change', function (event) {
    var el = event.target;
    var region = regionOf(el);
    if (!region) { return; }
    if (el.classList.contains('insurance-select-native')) {
      region.querySelector('.insurance-select-text').textContent = el.options[el.selectedIndex].text;
      send(region, 'refresh');
    }
    if (el.id === 'cardSelect') { showCard(region); }
    if (el.name === 'prearrival') { $$('#storagePrearrivalDescription').toggle(el.checked); }
    if (/\.cornell$/.test(el.name)) { $$(region).find('[data-cornell]').toggle(el.value === 'Yes'); }
    if (/\.region$/.test(el.name)) { regionChanged(region, el); }
    if (/\.building$/.test(el.name)) { initDates(region); }
  });

  /* ---- where: the building list follows the region; some regions have a street address ---- */

  var places = {};
  try { places = JSON.parse(document.getElementById('brss-places').textContent); } catch { places = {}; }

  function regionChanged(region, select) {
    var buildings = places[select.value] || [];
    var street = select.value !== '' && buildings.length === 0 || select.value === 'Other Address';
    var building = region.querySelector('select[name="' + select.name.replace(/region$/, 'building') + '"]');
    if (building) {
      building.innerHTML = '';
      [''].concat(street ? [] : buildings).forEach(function (name) {
        var option = document.createElement('option');
        option.value = name;
        option.textContent = name || '--None--';
        building.appendChild(option);
      });
      building.disabled = select.value === '';
      $$(region).find('[data-building]').toggle(!street);
    }
    $$(region).find('[data-street]').toggle(street);
    initDates(region);
  }

  /* ---- when: days that cannot be booked are greyed out ---- */

  var blocked = null;

  function loadBlocked(then) {
    if (blocked) { then(); return; }
    fetch('/BRSS_Dates', { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (rows) { blocked = rows; then(); })
      .catch(function () { blocked = []; then(); });
  }

  function iso(date) { return $$.datepicker.formatDate('yy-mm-dd', date); }
  function usToIso(text) { var m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text); return m ? m[3] + '-' + ('0' + m[1]).slice(-2) + '-' + ('0' + m[2]).slice(-2) : ''; }
  function toDate(day) { var p = day.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }

  function initDates(region) {
    $$(region).find('[data-dates]').each(function (index, info) {
      var group = $$(info).closest('.form-group');
      var field = group.find('input.date');
      var times = group.find('[data-times]');
      var timeSelect = times.find('select');
      var place = region.querySelector('select[name$=".region"]');
      var building = region.querySelector('select[name$=".building"]');
      var rows = function (day) {
        var b = building ? building.value : '';
        return blocked.filter(function (row) { return row.start <= day && day <= row.end && (!row.buildings.length || row.buildings.indexOf(b) !== -1); });
      };
      function showTimes(day) {
        times.show();
        var off = [];
        rows(day).forEach(function (row) { off = off.concat(row.windows); });
        timeSelect.find('option').each(function () { $$(this).prop('disabled', off.indexOf(this.value) !== -1 && this.value !== ''); });
        if (timeSelect.find('option:selected').prop('disabled')) { timeSelect.val(timeSelect.find('option:not([disabled])').first().val()); }
      }
      if (field.hasClass('hasDatepicker')) { field.datepicker('destroy'); }
      if (info.hasAttribute('data-plain')) {
        field.datepicker({ minDate: 0, firstDay: 0, dateFormat: 'mm/dd/yy' });
        return;
      }
      var first = blocked === null;
      loadBlocked(function () {
        times.hide();
        var settings = {
          minDate: toDate(info.getAttribute('data-min')),
          firstDay: 0,
          dateFormat: 'mm/dd/yy',
          beforeShowDay: function (date) {
            var day = iso(date);
            var free = !rows(day).some(function (row) { return row.allDay; });
            if (place && place.value === 'Ithaca College') { return [free && places['ithaca-days'].indexOf(day) !== -1]; }
            return [free];
          },
          onSelect: function (text) { $$(this).focus().blur(); showTimes(usToIso(text)); }
        };
        if (info.getAttribute('data-max')) { settings.maxDate = toDate(info.getAttribute('data-max')); }
        if (field.val() !== '') { showTimes(usToIso(field.val())); }
        field.datepicker(settings);
        /* clicked while the blocked days were still on their way: open it now, or the click did nothing */
        if (first && document.activeElement === field[0]) { field.datepicker('show'); }
      });
    });
  }

  /* ---- card ---- */

  var stripe = null;
  var numberField = null;

  function setUpPayment(region) {
    var box = region.querySelector('[data-payment]');
    numberField = null;
    if (!box) { return; }
    setUpTerms(box);
    if (box.getAttribute('data-kind') !== 'stripe') { return; }
    loadStripe(box.getAttribute('data-key'), function () {
      var elements = stripe.elements({ fonts: [{ cssSrc: 'https://fonts.googleapis.com/css2?family=Public+Sans:wght@400' }] });
      var style = { base: { fontFamily: '"Public Sans", Arial, sans-serif', fontSize: '16px', color: '#1A1614' } };
      var make = function (type, where, options) {
        var target = box.querySelector('[data-card-element="' + where + '"]');
        if (!target || target.classList.contains('StripeElement')) { return null; }
        var element = elements.create(type, $$.extend({ style: style }, options || {}));
        element.mount(target);
        return element;
      };
      numberField = make('cardNumber', 'number', { placeholder: '', showIcon: false });
      make('cardCvc', 'cvc', { placeholder: '' });
      make('cardExpiry', 'expiry', { placeholder: 'MM / YYYY' });
    });
  }

  var afterStripe = null;

  function loadStripe(key, then) {
    if (stripe) { then(); return; }
    var loading = afterStripe !== null;
    afterStripe = then; /* only the form on the page now matters */
    if (loading) { return; }
    var script = document.createElement('script');
    script.src = 'https://js.stripe.com/v3/';
    script.onload = function () { stripe = window.Stripe(key); afterStripe(); };
    script.onerror = function () { script.remove(); afterStripe = null; };
    document.head.appendChild(script);
  }

  /* "Pay with": a saved card shows its masked number; a new card opens the fields */
  function showCard(region) {
    var select = region.querySelector('#cardSelect');
    var option = select.options[select.selectedIndex];
    var number = option.getAttribute('data-number');
    $$(region).find('[data-new-card]').toggle(!number);
    $$(region).find('[data-card-element]').toggle(!number);
    $$(region).find('[data-card-saved]').toggle(!!number);
    var values = number
      ? { number: number, cvc: '***', expiry: option.getAttribute('data-month') + ' / ' + option.getAttribute('data-year') }
      : { number: '4242 4242 4242 4242', cvc: '123', expiry: '12 / 34' };
    $$(region).find('[data-card-fixed]').each(function () { this.value = values[this.getAttribute('data-card-fixed')]; });
  }

  function typedCard(region, card) {
    if (card.kind === 'simulator') { send(region, 'place', { setup: card.ref }); return; }
    if (!stripe || !numberField) { showMessages(region, errorHtml('The card fields are still loading. Please try again in a moment.')); return; }
    loader.showLoader();
    busy = true;
    stripe.confirmCardSetup(card.clientSecret, { payment_method: { card: numberField, billing_details: card.billing } }).then(function (result) {
      done();
      if (result.error) { showMessages(region, errorHtml(card.failed.replace('{0}', result.error.message))); return; }
      send(region, 'place', { setup: result.setupIntent.id });
    }, function () {
      done();
      showMessages(region, errorHtml('The card could not be checked. Nothing was charged. Please try again.'));
    });
  }

  document.addEventListener('click', function (event) {
    var fill = event.target.closest && event.target.closest('[data-fill-address]');
    if (!fill) { return; }
    event.preventDefault();
    var address = JSON.parse(fill.getAttribute('data-fill-address'));
    var region = regionOf(fill);
    Object.keys(address).forEach(function (name) {
      var field = region.querySelector('[name="payment.' + name + '"]');
      if (field) { field.value = address[name]; }
    });
  });

  function setUpTerms(box) {
    var container = $$(box).find('[data-payment-terms]');
    if (!container.size()) { return; }
    var tick = container.find('input:checkbox');
    container.find('.link').popup({
      title: 'Payment Terms',
      content: container.find('.payment-terms'),
      initCallback: function (popup) {
        popup.dialogObj.find('.id-popup-cancel').click(function () { tick.prop('checked', false); popup.hidePopup(); return false; });
        popup.dialogObj.find('.id-popup-agree').click(function () { tick.prop('checked', true).change(); popup.hidePopup(); return false; });
      },
      afterShowCallback: function (popup) { popup.dialogObj.find('.btn').blur(); },
      beforeShowCallback: function (popup) {
        var page = getPageSize();
        var most = page[2] > 767 ? Math.floor(page[3] * 0.8) : page[3];
        popup.dialogObj.find('.payment-scroll').css({ height: (most - 60 - 70 - 2) + 'px', overflow: 'auto' });
        return true;
      }
    });
  }

  /* ---- whenever a region is drawn ---- */

  function setUp(region) {
    $$('.ui-dialog.popup').remove();
    emulateTypeNumber();
    initDates(region);
    setUpPayment(region);
    if (region.getAttribute('data-region') === 'wizard' && !region.querySelector('[data-complete]')) {
      $$(region).wizard();
    } else {
      window.onbeforeunload = null;
      $$(region).find('.message.errorM3, .message.confirmM3').orderAlert();
    }
    if (region.querySelector('.message.errorM3') && /You must accept the payment terms/.test(region.textContent)) { markTerms(region); }
  }

  $$(function () {
    $$('[data-region]').each(function () { setUp(this); });
    $$('.sidebar').sidebarWaypoints();
  });
})(window.$$);

/* when an error banner fades, bring the error in the page into view (round 3 prep) */
(function () {
  if (!window.MutationObserver) { return; }
  new MutationObserver(function (changes) {
    changes.forEach(function (change) {
      Array.prototype.forEach.call(change.addedNodes || [], function (node) {
        if (!node.querySelector) { return; }
        var overlay = (node.closest && node.closest('.alert-overlay')) || node.querySelector('.alert-overlay');
        if (!overlay || !overlay.querySelector('.errorM3')) { return; }
        setTimeout(function () {
          var errors = Array.prototype.filter.call(document.querySelectorAll('.message.errorM3'), function (m) { return !m.closest('.alert-overlay') && m.offsetParent !== null; });
          if (errors.length) {
            var r = errors[0].getBoundingClientRect();
            if (r.bottom < 60 || r.top > window.innerHeight) { errors[0].scrollIntoView({behavior: 'smooth', block: 'center'}); }
          }
        }, 6600);
      });
    });
  }).observe(document.documentElement, {childList: true, subtree: true});
})();
