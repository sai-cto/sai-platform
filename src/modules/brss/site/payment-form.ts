/**
 * The payment form (BRSS_Form_Payment): "Pay with", billing address, card, and the payment terms.
 *
 * The one difference from the old site: the card number, security code and expiry are the card
 * processor's own fields inside our page, so a card number never reaches this server (it used to
 * pass through Salesforce). While the site runs on pretend cards, the fields hold a test card and
 * cannot be typed in, so nobody can enter a real one.
 */
import type { SavedCard } from '../services/payments';
import { BILLING_STATES, COUNTRIES, checkBilling, countryCode, stateCode } from './billing';
import { contentFile } from './content';
import { fieldError, idOf, input, type Errors } from './forms';
import { attrs, html, raw, type Html } from './html';

export const NEW_CARD = 'NEW_CARD_ID';

export type PaymentDraft = { card: string; address1: string; address2: string; country: string; state: string; city: string; zip: string; name: string; terms: boolean };
export const EMPTY_PAYMENT: PaymentDraft = { card: NEW_CARD, address1: '', address2: '', country: '', state: '', city: '', zip: '', name: '', terms: false };

/** How cards are taken here now. */
export type CardFields = { kind: 'stripe'; publishableKey: string; live: boolean } | { kind: 'simulator' } | { kind: 'off'; reason: string };

export const cardLabel = (card: SavedCard): string => `${card.brand} ending in ${card.last4}, expires ${card.expMonth ?? '?'}/${card.expYear ?? '?'}`;

/** What is wrong with the form, apart from the card itself (the processor checks that). */
export function paymentProblems(v: PaymentDraft, cards: SavedCard[], fields: CardFields, needTerms: boolean): { errors: string[]; payment: PaymentDraft } {
  const errors: string[] = [];
  let payment = v;
  if (fields.kind === 'off') errors.push(fields.reason);
  else if (v.card !== NEW_CARD) {
    if (!cards.some((card) => card.id === v.card)) errors.push('The saved card you picked could not be found. Nothing was charged. Please pick the card again or choose "A new card".');
  } else {
    if (!v.name.trim()) errors.push('Please add the name on the card.');
    const billing = checkBilling(v);
    errors.push(...billing.errors);
    payment = { ...v, country: billing.country, state: billing.state };
  }
  if (needTerms && !v.terms) errors.push('You must accept the payment terms.');
  return { errors, payment };
}

/** What the browser tells the processor about the card's owner. */
export function billingDetails(v: PaymentDraft, email: string | null) {
  const country = countryCode(v.country);
  return {
    name: v.name.trim(),
    email: email ?? undefined,
    address: { line1: v.address1 || undefined, line2: v.address2 || undefined, city: v.city || undefined, state: country === 'US' ? stateCode(v.state) : v.state || undefined, postal_code: v.zip || undefined, country: country ?? undefined },
  };
}

const options = (values: string[]) => values.map((value) => html`<option value="${value}"></option>`);
const label = (text: string | Html) => html`<div class="form-label">${text}</div>`;

export type PaymentFormOptions = { cards: SavedCard[]; fields: CardFields; showTerms?: boolean; fillAddress?: { label: string; address: { address1: string; address2: string; city: string; zip: string; state: string; country: string } } };

export function paymentForm(v: PaymentDraft, errors: Errors, o: PaymentFormOptions): Html {
  const saved = o.cards.find((card) => card.id === v.card) ?? null;
  const n = (field: string) => `payment.${field}`;
  const readonly = saved ? { readonly: true } : {};
  return html`<div data-payment${attrs({ 'data-kind': o.fields.kind, 'data-key': o.fields.kind === 'stripe' ? o.fields.publishableKey : null })}>
<div class="form-group">
<div class="form-label hor">Pay with</div>
<div class="overflow form-stretchmax"><select id="cardSelect" name="${n('card')}" aria-label="Pay with"><option value="${NEW_CARD}">A new card</option>${o.cards.map((card) => html`<option${attrs({ value: card.id, selected: card.id === v.card, 'data-number': `****${card.last4}`, 'data-month': String(card.expMonth ?? '').padStart(2, '0'), 'data-year': card.expYear })}>${cardLabel(card)}</option>`)}</select></div>
</div>
<datalist id="brss-states">${options(BILLING_STATES)}</datalist>
<datalist id="brss-countries">${options(COUNTRIES)}</datalist>
<div data-new-card${attrs({ style: saved ? 'display: none' : null })}>
<br /><br />
<div class="form-heading">Billing Address</div>
<div class="form-group colpane two-cols">
<div class="col12 form-stretch">${label('Address 1')}${input(n('address1'), v.address1, errors, { maxlength: 200, autocomplete: 'address-line1', label: 'Billing address 1', ...readonly })}</div>
<div class="col12 form-stretch">${label('Address 2')}${input(n('address2'), v.address2, errors, { maxlength: 200, autocomplete: 'address-line2', label: 'Billing address 2', ...readonly })}</div>
</div>
<div class="form-group colpane two-cols">
<div class="col12 colpane">
<div class="col12 form-stretch p-right">${label('Country')}<input${attrs({ id: idOf(n('country')), type: 'text', name: n('country'), value: v.country, list: 'brss-countries', autocomplete: 'country-name', maxlength: 80, 'aria-label': 'Billing country' })} /></div>
<div class="col12 form-stretch">${label(html`State <span class="form-helper" style="display:inline">(required in the US)</span>`)}<input${attrs({ id: idOf(n('state')), type: 'text', name: n('state'), value: v.state, list: 'brss-states', autocomplete: 'address-level1', maxlength: 80, 'aria-label': 'Billing state' })} /></div>
</div>
<div class="col12 colpane">
<div class="col70p form-stretch p-right">${label('City')}${input(n('city'), v.city, errors, { maxlength: 80, autocomplete: 'address-level2', label: 'Billing city' })}</div>
<div class="col30p form-stretch">${label('Zip')}${input(n('zip'), v.zip, errors, { maxlength: 12, autocomplete: 'postal-code', label: 'Billing zip' })}</div>
</div>
</div>
${o.fillAddress ? html`<div class="clearfix"><br /><a href="#" class="btn btn-small btn-secondary right" data-fill-address="${JSON.stringify(o.fillAddress.address)}">${o.fillAddress.label}</a></div>` : null}
</div>
<br /><br />
<div class="form-heading">Credit Card Information</div>
<div class="form-group colpane two-cols">
<div class="col12 form-stretch" data-new-card${attrs({ style: saved ? 'display: none' : null })}>${label('Name on Card')}${input(n('name'), v.name, errors, { maxlength: 120, autocomplete: 'cc-name', label: 'Name on Card' })}</div>
<div class="col12 colpane">
<div class="col45 form-stretch p-right">${label('Card Number')}${cardField('number', 'Card Number', saved ? `****${saved.last4}` : '4242 4242 4242 4242', o.fields, !!saved)}</div>
<div class="col15 form-stretch">${label('CVC')}${cardField('cvc', 'CVC', saved ? '***' : '123', o.fields, !!saved)}</div>
</div>
</div>
<div class="form-group colpane two-cols">
<div class="col12">
${label('Expiration Date')}
<div class="clearfix"><div class="left p-right" style="width: 150px">${cardField('expiry', 'Expiration Date', saved ? `${String(saved.expMonth ?? '').padStart(2, '0')} / ${saved.expYear ?? ''}` : '12 / 34', o.fields, !!saved)}<div class="form-helper">Month / Year</div></div></div>
</div>
${
  o.showTerms === false
    ? null
    : html`<div class="col12" data-payment-terms>${label(html`&nbsp;`)}<input${attrs({ type: 'checkbox', id: idOf(n('terms')), name: n('terms'), value: '1', checked: v.terms, 'aria-label': 'I agree to payment terms' })} /><div class="form-label">I agree to <a href="/BRSS_TermsAndConditions" class="link">payment terms</a></div>
<div class="payment-terms" style="width:800px; max-width:100%; display: none"><div class="payment-scroll">${raw(contentFile('payment-terms'))}</div><div class="popup-buttons"><a href="#" class="btn id-popup-cancel">Cancel</a> <a href="#" class="btn btn-primary id-popup-agree">Agree</a></div></div>${fieldError(errors, n('terms'))}</div>`
}
</div>
${o.fields.kind === 'simulator' ? html`<p class="small-note" data-test-cards>Test site: this is a pretend card. No real card can be entered and nothing is charged.</p>` : null}
${o.fields.kind === 'stripe' && !o.fields.live ? html`<p class="small-note" data-test-cards>Test site: use the test card 4242 4242 4242 4242 with any future date and any CVC. Nothing is really charged.</p>` : null}
${o.fields.kind === 'off' ? html`<div class="alert alert-warning">${o.fields.reason}</div>` : null}
</div>`;
}

/** A card field: the processor's own (an empty box it fills), or a fixed value nobody can type in. */
function cardField(which: 'number' | 'cvc' | 'expiry', name: string, shown: string, fields: CardFields, saved: boolean): Html {
  const fixed = html`<input${attrs({ type: 'text', value: shown, readonly: true, tabindex: -1, 'aria-label': name, 'data-card-fixed': which })} />`;
  if (fields.kind !== 'stripe') return fixed;
  return html`<div class="card-element" data-card-element="${which}"${attrs({ style: saved ? 'display: none' : null })}></div><div data-card-saved="${which}"${attrs({ style: saved ? null : 'display: none' })}>${fixed}</div>`;
}
