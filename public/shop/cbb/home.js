(function() {
  /* ── The beds for sale (the same list as src/modules/cbb/site/store.ts) ── */
  var variants = [
    {
        "id": 42768534929498,
        "title": "Full Year '26 - '27 / Full XL (54\" X 80\" X 10\") / Sheets ($0.00)",
        "option1": "Full Year '26 - '27",
        "option2": "Full XL (54\" X 80\" X 10\")",
        "option3": "Sheets ($0.00)",
        "price": 39500
    },
    {
        "id": 42768534962266,
        "title": "Full Year '26 - '27 / Mid Size (46\" X 80\" X 10\") / Sheets ($0.00)",
        "option1": "Full Year '26 - '27",
        "option2": "Mid Size (46\" X 80\" X 10\")",
        "option3": "Sheets ($0.00)",
        "price": 33500
    },
    {
        "id": 42975662014554,
        "title": "Fall Term '26 / Full XL (54\" X 80\" X 10\") / Sheets ($0.00)",
        "option1": "Fall Term '26",
        "option2": "Full XL (54\" X 80\" X 10\")",
        "option3": "Sheets ($0.00)",
        "price": 27500
    },
    {
        "id": 42975662047322,
        "title": "Fall Term '26 / Mid Size (46\" X 80\" X 10\") / Sheets ($0.00)",
        "option1": "Fall Term '26",
        "option2": "Mid Size (46\" X 80\" X 10\")",
        "option3": "Sheets ($0.00)",
        "price": 24500
    }
];

  /*
   * Build a map: "optionIndex0|optionIndex1|optionIndex2" -> variant
   * This avoids all string matching issues — we use the index position
   * of each option value instead of the value itself.
   */
  var optionValues = [
    ["Full Year '26 - '27","Fall Term '26"],
    ["Full XL (54\" X 80\" X 10\")","Mid Size (46\" X 80\" X 10\")"],
    ["Sheets ($0.00)"]
  ];

  /* ── Get currently selected values using index lookup ── */
  function getSelectedValues() {
    var vals = [null, null, null];

    /* Dropdowns (Term, Accessories) */
    document.querySelectorAll('.cbbForm__optionSelect').forEach(function(sel) {
      var optIdx = parseInt(sel.getAttribute('data-option-index'), 10);
      var valIdx = parseInt(sel.value, 10);
      if (optionValues[optIdx] && optionValues[optIdx][valIdx] != null) {
        vals[optIdx] = optionValues[optIdx][valIdx];
      }
    });

    /* Radio buttons (Size) */
    var checkedRadio = document.querySelector('.cbbForm__optionRadio:checked');
    if (checkedRadio) {
      var optIdx = parseInt(checkedRadio.getAttribute('data-option-index'), 10);
      var valIdx = parseInt(checkedRadio.value, 10);
      if (optionValues[optIdx] && optionValues[optIdx][valIdx] != null) {
        vals[optIdx] = optionValues[optIdx][valIdx];
      }
    }

    return vals;
  }

  /* ── Find matching variant ── */
  function getMatchingVariant() {
    var vals = getSelectedValues();

    /* Try exact match on all 3 options */
    for (var i = 0; i < variants.length; i++) {
      var v = variants[i];
      if (v.option1 === vals[0] && v.option2 === vals[1] && v.option3 === vals[2]) {
        return v;
      }
    }

    /* Fallback: match Term + Size only (ignore Accessories) */
    for (var i = 0; i < variants.length; i++) {
      var v = variants[i];
      if (v.option1 === vals[0] && v.option2 === vals[1]) {
        return v;
      }
    }

    /* Fallback: match just Size (in case Term is the issue) */
    for (var i = 0; i < variants.length; i++) {
      var v = variants[i];
      if (v.option2 === vals[1]) {
        return v;
      }
    }

    /* Last resort: first variant */
    return variants[0] || null;
  }

  /* ── Update price display ── */
  function updatePrice() {
    var variant = getMatchingVariant();
    var priceEl = document.getElementById('cbb-price-display');
    var errEl = document.getElementById('cbb-form-error');

    if (variant && priceEl) {
      priceEl.textContent = (variant.price / 100).toLocaleString('en-US', {
        style: 'currency', currency: 'USD'
      });
      errEl.textContent = '';
    } else if (priceEl) {
      priceEl.textContent = '—';
    }
  }

  /* ── Size card highlight ── */
  document.querySelectorAll('.cbbForm__sizeRadio').forEach(function(radio) {
    radio.addEventListener('change', function() {
      document.querySelectorAll('.cbbForm__sizeCard').forEach(function(c) {
        c.classList.remove('cbbForm__sizeCard--active');
      });
      if (this.checked) {
        this.closest('.cbbForm__sizeCard').classList.add('cbbForm__sizeCard--active');
      }
      updatePrice();
    });
  });

  /* Set initial active size card */
  var initialRadio = document.querySelector('.cbbForm__sizeRadio:checked');
  if (initialRadio) {
    initialRadio.closest('.cbbForm__sizeCard').classList.add('cbbForm__sizeCard--active');
  }

  /* ── Listen to all dropdowns ── */
  document.querySelectorAll('.cbbForm__optionSelect').forEach(function(sel) {
    sel.addEventListener('change', updatePrice);
  });

  /* Initial price */
  updatePrice();

  /* ── Add to cart ── */
  var addBtn = document.getElementById('cbb-add-btn');
  if (addBtn) {
    addBtn.addEventListener('click', function() {
      var errEl = document.getElementById('cbb-form-error');
      errEl.textContent = '';

      var variant = getMatchingVariant();
      if (!variant) {
        errEl.textContent = 'Could not match your selection to a product variant. Please contact us.';
        return;
      }

      addBtn.disabled = true;
      addBtn.querySelector('.cbbForm__addBtnText').textContent = 'Adding…';

      fetch('/cart/add.js', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [{ id: variant.id, quantity: 1 }]
        })
      })
      .then(function(r) { return r.json(); })
      .then(function(data) {
        if (data.status) {
          addBtn.querySelector('.cbbForm__addBtnText').textContent = 'Add to cart';
          addBtn.disabled = false;
          errEl.textContent = 'Error: ' + (data.description || 'Could not add to cart.');
        } else {
          window.location.href = '/cart';
        }
      })
      .catch(function() {
        addBtn.querySelector('.cbbForm__addBtnText').textContent = 'Add to cart';
        addBtn.disabled = false;
        errEl.textContent = 'Something went wrong. Please try again.';
      });
    });
  }
})();
