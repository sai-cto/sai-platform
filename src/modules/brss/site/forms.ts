/**
 * The building blocks of the customer pages' forms, with the same markup and class names as the
 * Salesforce pages they replace (BRSS_Form_Appointment, _StorageOptions, _Supplies, _ShipHome,
 * pageMessages), so the site's own stylesheets draw them exactly as before. Field names are
 * "<group>.<field>"; public/brss/site/customer.js makes the date fields and the region list work.
 */
import { BUILDINGS, REGIONS, TIME_WINDOWS, isStreetAddressRegion } from '../constants';
import type { Product } from '../services/catalog';
import { attrs, html, usd, type Html, type Value } from './html';

export type Errors = Record<string, string>;
export type Message = { severity: 'error' | 'confirm' | 'warning' | 'info'; text: string };

const TITLES: Record<Message['severity'], { css: string; title: string }> = {
  error: { css: 'errorM3', title: 'Error:' },
  confirm: { css: 'confirmM3', title: 'Success:' },
  warning: { css: 'warningM3', title: 'Warning:' },
  info: { css: 'infoM3', title: 'Info:' },
};

/** The messages at the top of a form. Several of one kind are listed together, as Salesforce did. */
export function pageMessages(messages: Message[]): Html {
  const kinds = [...new Set(messages.map((m) => m.severity))];
  return html`<div class="page-messages">${kinds.map((kind) => {
    const texts = messages.filter((m) => m.severity === kind).map((m) => m.text);
    const { css, title } = TITLES[kind];
    const body = texts.length === 1 ? html`${texts[0]}<br />` : html`<ul>${texts.map((t) => html`<li>${t}</li>`)}</ul>`;
    return html`<div class="message ${css}" role="alert"><table border="0" cellpadding="0" cellspacing="0" class="messageTable" style="padding:0px;margin:0px;"><tbody><tr valign="top"><td></td><td class="messageCell"><div class="messageText"><span><h4>${texts.length > 1 ? `${title.slice(0, -1)}s:` : title}</h4></span>${body}</div></td></tr></tbody></table></div>`;
  })}</div>`;
}

export const REQUIRED = 'You must enter a value';

export function fieldError(errors: Errors, name: string): Html | null {
  return errors[name] ? html`<div class="errorMsg"><strong>Error:</strong> ${errors[name]}</div>` : null;
}

type InputOptions = { type?: string; cls?: string; maxlength?: number; autocomplete?: string; placeholder?: string; readonly?: boolean; style?: string; label?: string; inputmode?: string };

export function input(name: string, value: string | null | undefined, errors: Errors, options: InputOptions = {}): Html {
  const { type: asked = 'text', cls = '', label, ...given } = options;
  // The stylesheets draw text boxes by type="text", which is what Salesforce made of email fields too.
  const email = asked === 'email';
  const type = email ? 'text' : asked;
  const rest = email ? { inputmode: 'email', ...given } : given;
  const classes = [cls, errors[name] ? 'error' : ''].filter(Boolean).join(' ');
  return html`<input${attrs({ id: idOf(name), name, type, value: value ?? '', class: classes || null, 'aria-label': label ?? null, 'aria-invalid': errors[name] ? 'true' : null, ...rest })} />${fieldError(errors, name)}`;
}

export function textarea(name: string, value: string | null | undefined, errors: Errors, rows = 2, label?: string): Html {
  return html`<textarea${attrs({ id: idOf(name), name, rows, maxlength: 255, 'aria-label': label ?? null, class: errors[name] ? 'error' : null })}>${value ?? ''}</textarea>${fieldError(errors, name)}`;
}

export type Option = string | { value: string; label: string };

export function select(name: string, value: string | null | undefined, options: readonly Option[], errors: Errors, extra: { none?: string | null; cls?: string; disabled?: boolean; label?: string } = {}): Html {
  const none = extra.none === undefined ? '--None--' : extra.none;
  const list = options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o));
  return html`<select${attrs({ id: idOf(name), name, class: [extra.cls, errors[name] ? 'error' : ''].filter(Boolean).join(' ') || null, disabled: extra.disabled ?? false, 'aria-label': extra.label ?? null })}>${none === null ? null : html`<option value="">${none}</option>`}${list.map((o) => html`<option${attrs({ value: o.value, selected: o.value === (value ?? '') })}>${o.label}</option>`)}</select>${fieldError(errors, name)}`;
}

export function checkbox(name: string, checked: boolean, text: Value, cls = ''): Html {
  return html`<label for="${idOf(name)}" class="form-label chbx ${cls}"><input${attrs({ id: idOf(name), type: 'checkbox', name, value: '1', checked })} /><span class="overflow">${text}</span></label>`;
}

export const idOf = (name: string): string => `f-${name.replace(/[^\w-]/g, '-')}`;

const label = (text: Value, required = false): Html => html`<div class="form-label${required ? ' req' : ''}">${text}</div>`;

// ---- a visit: where and when ----------------------------------------------------------------

export type VisitDraft = {
  region: string;
  building: string;
  address1: string;
  address2: string;
  city: string;
  zip: string;
  room: string;
  elevator: boolean;
  phone: string;
  date: string;
  time: string;
  email: string;
  boxes: string;
  nonBoxed: string;
  notes: string;
};

export const EMPTY_VISIT: VisitDraft = { region: '', building: '', address1: '', address2: '', city: '', zip: '', room: '', elevator: false, phone: '', date: '', time: '', email: '', boxes: '', nonBoxed: '', notes: '' };

/** 0 to 14, then "15+". */
export const ITEM_COUNTS = [...Array.from({ length: 15 }, (_, i) => String(i)), '15+'];

/** Ithaca College pickups run on these days only. */
export const ITHACA_COLLEGE_DAYS = ['2027-05-09', '2027-05-10', '2027-05-11'];

export type VisitFormOptions = {
  dateLabel?: string;
  showAddress?: boolean;
  showItems?: boolean;
  showEmail?: boolean;
  dateRequired?: boolean;
  supplyInfo?: string;
  /** The earliest day offered, and the last one ('YYYY-MM-DD'). */
  minDay: string;
  maxDay?: string | null;
};

export function appointmentForm(group: string, v: VisitDraft, errors: Errors, options: VisitFormOptions): Html {
  const { showAddress = true, showItems = false, showEmail = false, dateRequired = true } = options;
  const n = (field: string) => `${group}.${field}`;
  const street = isStreetAddressRegion(v.region);
  return html`<style type="text/css">
.form-label.req:after, .req-mark { content: " *"; color: #c8102e; font-weight: 700; }
.req-legend { font-size: 12px; color: #52606d; margin: 0 0 8px; }
</style>
${showAddress || dateRequired || showEmail ? html`<div class="req-legend"><span style="color:#c8102e;font-weight:700">*</span> Required</div>` : null}
${
  showAddress
    ? html`<div class="form-group colpane two-cols">
<div class="col12 form-stretch">${label('Region', true)}${select(n('region'), v.region, REGIONS, errors, { cls: 'id-appointmentRegionSelect', label: 'Region' })}</div>
<div class="col12 form-stretch" data-building${attrs({ style: street ? 'display: none' : null })}>${label('Building', true)}${select(n('building'), v.building, BUILDINGS[v.region] ?? [], errors, { disabled: !v.region, label: 'Building' })}</div>
</div>
&nbsp;&nbsp;
<div data-street${attrs({ style: street ? null : 'display: none' })}>
<div class="form-group colpane two-cols">
<div class="col12 form-stretch">${label('Address 1', true)}${input(n('address1'), v.address1, errors, { maxlength: 200, label: 'Address 1' })}</div>
<div class="col12 form-stretch">${label('Address 2')}${input(n('address2'), v.address2, errors, { maxlength: 200, label: 'Address 2' })}</div>
</div>
<div class="form-group colpane two-cols">
<div class="col12 form-stretch">${label('City', true)}${input(n('city'), v.city, errors, { maxlength: 40, label: 'City' })}</div>
<div class="col12 form-stretch">${label('Zip', true)}${input(n('zip'), v.zip, errors, { cls: 'id-number-emulator', maxlength: 10, label: 'Zip' })}</div>
</div>
</div>
&nbsp;&nbsp;
<div class="form-group colpane two-cols">
<div class="col12 colpane">
<div class="col12 form-stretchmax">${label('Room/Apt No.', true)}${input(n('room'), v.room, errors, { cls: 'id-number-emulator s6', maxlength: 5, label: 'Room/Apt No.' })}</div>
<div class="overflow">${label(html`&nbsp;`)}${checkbox(n('elevator'), v.elevator, 'Elevator In Building')}</div>
</div>
<div class="col12 form-stretch">${label('Phone Number', true)}${input(n('phone'), v.phone, errors, { type: 'tel', maxlength: 40, label: 'Phone Number' })}</div>
</div>`
    : null
}
<div class="form-group colpane two-cols">
<div class="col12">
<div class="left p-right">${label(options.dateLabel ?? 'Delivery Date', dateRequired)}${input(n('date'), v.date, errors, { cls: 'date', autocomplete: 'off', label: options.dateLabel ?? 'Delivery Date' })}</div>
<div class="overflow form-stretchmax" data-times>${label('Time', dateRequired)}${select(n('time'), v.time, TIME_WINDOWS, errors, { label: 'Time' })}</div>
<span data-dates${attrs({ 'data-min': options.minDay, 'data-max': options.maxDay ?? null })}></span>
</div>
${options.supplyInfo ? html`<div class="col12 form-stretch"><div style="font-size: 1.3rem">${options.supplyInfo}</div></div>` : null}
</div>
${
  showEmail
    ? html`<div class="form-group">
<div class="form-group colpane two-cols">
<div class="col12 form-stretch">${label('Email', true)}${input(n('email'), v.email, errors, { type: 'email', maxlength: 80, label: 'Email' })}</div>
${showItems ? html`<div class="col12 form-stretch">${label('Estimated # of boxed items')}${select(n('boxes'), v.boxes, ITEM_COUNTS, errors, { label: 'Estimated # of boxed items' })}</div>` : null}
</div>
<div class="form-group colpane two-cols">
<div class="col12 form-stretch">${label('Notes')}${textarea(n('notes'), v.notes, errors, 3, 'Notes')}</div>
${showItems ? html`<div class="col12 form-stretch">${label('Estimated # of non-boxed items')}${select(n('nonBoxed'), v.nonBoxed, ITEM_COUNTS, errors, { label: 'Estimated # of non-boxed items' })}</div>` : null}
</div>
</div>`
    : html`<div class="form-group form-stretch">${label('Notes')}${textarea(n('notes'), v.notes, errors, 2, 'Notes')}</div>`
}`;
}

// ---- storage term -----------------------------------------------------------------------------

export const STORAGE_TERMS = [
  { value: '4', label: '3-4' },
  { value: '6', label: '5-6' },
  { value: '8', label: '7-8' },
] as const;

export function storageOptionsForm(v: { term: string; prearrival: boolean }, errors: Errors): Html {
  return html`<div class="form-group">
<div class="form-label hor-const">Storage Term In Months</div>
<div class="form-stretchmax">${select('term', v.term, STORAGE_TERMS, errors, { none: '', label: 'Storage Term In Months' })}</div>
</div>
<table cellpadding="0" cellspacing="0" border="0" class="data-table storage-term-helper">
<colgroup span="3"><col width="34%" /><col width="34%" /></colgroup>
<thead><tr><th>Time Length</th><th>Term Length</th><th>Example</th></tr></thead>
<tbody>
<tr><td>3-4 months</td><td>1 Term</td><td>Summer</td></tr>
<tr><td>5-6 months</td><td>1.5 Terms</td><td>Semester</td></tr>
<tr><td>7-8 months</td><td>2 Terms</td><td>Summer &amp; Semester</td></tr>
</tbody>
</table>
<div class="form-group id-prearrivalContainer">${checkbox('prearrival', v.prearrival, html`<b>Pre-arrival delivery</b> — Will you be living in Cornell on-campus housing next year?<br /><span style="font-size: 12px;">* <b>Important:</b> Sorority and fraternity housing is <b>NOT</b> considered on-campus housing.</span>`)}</div>
<div class="alert" id="storagePrearrivalDescription"${attrs({ style: v.prearrival ? null : 'display: none' })}>Customers storing for the summer and living in Cornell on-campus housing will receive complimentary pre-arrival drop off delivery of their storage items before they return to campus. In other words, your belongings will be waiting in your room!</div>`;
}

// ---- supplies ---------------------------------------------------------------------------------

/**
 * The supplies on sale: active, on the price list once each. The delivery fee comes first, as before.
 * Old duplicate rows ("Large Box" next to "Large Box (Supplies)") were switched off in the
 * Salesforce price book; only the names that say "(Supplies)" are sold online when there are any.
 */
export function supplyProducts(products: Product[]): { delivery: Product | null; items: Product[] } {
  const supplies = products.filter((p) => p.family === 'Supplies' && p.isActive);
  const items = supplies.filter((p) => p.role !== 'supplies_delivery').sort((a, b) => a.name.localeCompare(b.name));
  const named = items.filter((p) => p.name.endsWith('(Supplies)'));
  return { delivery: supplies.find((p) => p.role === 'supplies_delivery') ?? null, items: named.length > 0 ? named : items };
}

const DELIVERY_TEXT = 'Must be added to order if you are purchasing supplies online for delivery. If you do not want supplies delivered, please skip this entire supplies section of the checkout form.';

export function suppliesForm(products: Product[], quantities: Record<string, string>, errors: Errors): Html {
  const { delivery, items } = supplyProducts(products);
  const row = (product: Product, description: string | null, quantity: Html | null) => html`<tr>
<td><div class="title">${product.name}</div><div class="description">${description}</div></td>
<td class="price">${usd(product.priceCents)}</td>
<td><div class="form-stretch">${quantity}</div></td>
</tr>`;
  return html`<style>
table.supplies-table { width: 100%; table-layout: fixed; }
table.supplies-table th, table.supplies-table td, table.supplies-table .title, table.supplies-table .description { white-space: normal; overflow-wrap: anywhere; }
table.supplies-table td.price { white-space: nowrap; }
table.supplies-table input { width: 100%; max-width: 72px; box-sizing: border-box; }
@media (max-width: 600px) {
table.supplies-table th, table.supplies-table td { padding-left: 6px; padding-right: 6px; }
table.supplies-table th { font-size: 11px; letter-spacing: 0; }
table.supplies-table .description { font-size: 13px; }
}
</style>
<table class="data-table supplies-table"><colgroup><col width="55%" /><col width="25%" /><col width="20%" /></colgroup>
<thead><tr><th scope="col">Product Name</th><th scope="col" class="price">List Price</th><th scope="col">Quantity</th></tr></thead>
<tbody>${delivery ? row(delivery, delivery.description?.replace(/\s+/g, ' ').trim() || DELIVERY_TEXT, Object.values(quantities).some((q) => Number(q) > 0) ? html`1` : null) : null}
${items.map((p) => row(p, p.description, input(`supplies.${p.id}`, quantities[p.id], errors, { inputmode: 'numeric', maxlength: 3, label: `How many: ${p.name}` })))}</tbody></table>`;
}

// ---- ship to home ------------------------------------------------------------------------------

export type ShipDraft = { address1: string; address2: string; state: string; city: string; zip: string; name: string; phone: string; date: string };
export const EMPTY_SHIP: ShipDraft = { address1: '', address2: '', state: '', city: '', zip: '', name: '', phone: '', date: '' };

export const US_STATES = ['Alabama', 'Alaska', 'Arizona', 'Arkansas', 'California', 'Colorado', 'Connecticut', 'Delaware', 'District of Columbia', 'Florida', 'Georgia', 'Hawaii', 'Idaho', 'Illinois', 'Indiana', 'Iowa', 'Kansas', 'Kentucky', 'Louisiana', 'Maine', 'Maryland', 'Massachusetts', 'Michigan', 'Minnesota', 'Mississippi', 'Missouri', 'Montana', 'Nebraska', 'Nevada', 'New Hampshire', 'New Jersey', 'New Mexico', 'New York', 'North Carolina', 'North Dakota', 'Ohio', 'Oklahoma', 'Oregon', 'Pennsylvania', 'Rhode Island', 'South Carolina', 'South Dakota', 'Tennessee', 'Texas', 'Utah', 'Vermont', 'Virginia', 'Washington', 'West Virginia', 'Wisconsin', 'Wyoming'];

export function shipHomeForm(v: ShipDraft, errors: Errors, options: { showDate?: boolean; minDay?: string } = {}): Html {
  const n = (field: string) => `ship.${field}`;
  return html`<div class="form-group colpane two-cols">
<div class="col12 form-stretch">${label('Address 1')}${input(n('address1'), v.address1, errors, { maxlength: 200, label: 'Address 1' })}</div>
<div class="col12 form-stretch">${label('Address 2')}${input(n('address2'), v.address2, errors, { maxlength: 200, label: 'Address 2' })}</div>
</div>
<div class="form-group colpane two-cols">
<div class="col12 form-stretch">${label('State')}${select(n('state'), v.state, US_STATES, errors, { label: 'State' })}</div>
<div class="col12 colpane">
<div class="col70p form-stretch p-right">${label('City')}${input(n('city'), v.city, errors, { maxlength: 80, label: 'City' })}</div>
<div class="col30p form-stretch">${label('Zip')}${input(n('zip'), v.zip, errors, { maxlength: 10, inputmode: 'numeric', label: 'Zip' })}</div>
</div>
</div>
<div class="form-group colpane two-cols">
<div class="col12 form-stretch">${label('Addressed To')}${input(n('name'), v.name, errors, { maxlength: 100, label: 'Addressed To' })}</div>
<div class="col12">
${options.showDate ? html`<div class="left p-right">${label('Date')}${input(n('date'), v.date, errors, { cls: 'date', autocomplete: 'off', label: 'Date' })}<span data-dates data-plain="1"${attrs({ 'data-min': options.minDay ?? null })}></span></div>` : null}
<div class="overflow form-stretch">${label('Phone Number')}${input(n('phone'), v.phone, errors, { type: 'tel', maxlength: 40, label: 'Phone Number' })}</div>
</div>
</div>`;
}
