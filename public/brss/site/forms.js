/*
 * The forms on the public pages (Contact, "Request a move"). They work without this script too; it
 * shows the right fields, checks before sending and stops a second click. The server checks again.
 */
(function () {
  'use strict';

  Array.prototype.forEach.call(document.querySelectorAll('form[data-once]'), function (form) {
    form.addEventListener('submit', function () {
      var button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      button.style.opacity = '0.7';
      button.textContent = form.getAttribute('data-once');
    });
  });

  var move = document.querySelector('form[data-move-form]');
  if (!move) { return; }
  var buildings = JSON.parse(document.getElementById('cmr-buildings').textContent);
  var field = function (name) { return move.elements[name]; };

  Array.prototype.forEach.call(move.querySelectorAll('[data-place]'), function (place) {
    var region = place.querySelector('select[name$="Region"]');
    region.addEventListener('change', function () {
      var list = buildings[region.value] || [];
      var street = region.value !== '' && list.length === 0 || region.value === 'Other Address';
      var select = place.querySelector('[data-building] select');
      select.innerHTML = '';
      ['Choose a building'].concat(street ? [] : list).forEach(function (name, i) {
        var option = document.createElement('option');
        option.value = i === 0 ? '' : name;
        option.textContent = name;
        select.appendChild(option);
      });
      place.querySelector('[data-building]').style.display = street ? 'none' : '';
      place.querySelector('[data-room] [data-label]').textContent = street ? 'Street address' : 'Room';
      required();
    });
  });

  function required() {
    Array.prototype.forEach.call(move.querySelectorAll('.cmr-req'), function (el) {
      var hidden = el.closest('[data-building]') && el.closest('[data-building]').style.display === 'none';
      el.required = !hidden;
    });
    var other = field('itemOther').checked;
    var boxes = field('needsBoxes').value === 'Yes';
    move.querySelector('[data-other]').style.display = other ? 'block' : 'none';
    move.querySelector('[data-boxes]').style.display = boxes ? 'block' : 'none';
    field('otherItems').required = other;
    field('boxesNeeded').required = boxes;
  }

  move.addEventListener('change', function (event) {
    if (event.target.setCustomValidity) { event.target.setCustomValidity(''); }
    required();
  });
  required();

  function minutes(value) { var p = value.split(':'); return (+p[0]) * 60 + (+p[1]); }

  move.addEventListener('submit', function (event) {
    required();
    var start = field('windowStart');
    var end = field('windowEnd');
    var message = '';
    if (start.value && end.value) {
      if (minutes(end.value) <= minutes(start.value)) { message = 'The end time must be after the start time.'; }
      else if (minutes(end.value) - minutes(start.value) < 120) { message = 'Your window must be at least 2 hours.'; }
    }
    end.setCustomValidity(message);
    var items = move.querySelectorAll('input.cmr-item');
    items[0].setCustomValidity(move.querySelector('input.cmr-item:checked') ? '' : 'Tick at least one.');
    var boxes = field('boxesNeeded');
    boxes.setCustomValidity(!boxes.required || (/^[0-9]{1,4}$/.test(boxes.value) && +boxes.value >= 1) ? '' : 'Enter a whole number, 1 or more.');
    if (!move.reportValidity()) { event.preventDefault(); return; }
    var button = move.querySelector('button[type="submit"]');
    button.disabled = true;
    button.style.opacity = '0.6';
    button.textContent = 'Sending…';
  });
})();
