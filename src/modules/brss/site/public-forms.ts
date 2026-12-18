/**
 * The two forms anyone can send: "Questions? Send us an email" (Contact) and "Request a move"
 * (Services › Moving on campus). Checked here, saved by services/requests.ts. Each has a field hidden
 * from people: a robot that fills it in is thanked and nothing is saved.
 */
import { BUILDINGS, REGIONS, isStreetAddressRegion } from '../constants';
import { addDays } from '../rules';
import { blankToNull, today } from '../services/common';
import { saveMessage, saveMoveRequest, type WebMoveRequest } from '../services/requests';
import type { BrssSettings } from '../settings';
import type { BusinessContext } from '@/core/tenancy/context';
import { cleanEmail, type SiteCustomer } from './accounts';
import { pageMessages, type Message } from './forms';
import { attrs, fullDay, html, jsonForScript, raw, type Html } from './html';

const text = (form: FormData, name: string, max: number): string => {
  const given = form.get(name);
  return typeof given === 'string' ? given.trim().slice(0, max) : '';
};
const TRAP = 'website';
const caughtRobot = (form: FormData) => text(form, TRAP, 10) !== '';
const trap = (cls: string) => html`<div class="${cls}" aria-hidden="true" style="position: absolute; left: -10000px; width: 1px; height: 1px; overflow: hidden"><label for="f-website">Leave this empty</label><input type="text" id="f-website" name="${TRAP}" tabindex="-1" autocomplete="off" /></div>`;

// ---- contact ------------------------------------------------------------------------------------------

type Contact = { email: string; name: string; subject: string; message: string };
const NO_CONTACT: Contact = { email: '', name: '', subject: '', message: '' };

export function contactForm(v: Contact = NO_CONTACT, messages: Message[] = []): Html {
  const field = (id: string, label: string, control: Html) => html`<div style="display: flex; flex-direction: column; gap: 6px"><label for="${id}">${label} <span class="s26-req">*</span></label>${control}</div>`;
  const line = (name: keyof Contact, label: string, more: Record<string, string | number>) => field(`c-${name}`, label, html`<input${attrs({ id: `c-${name}`, name, type: 'text', value: v[name], required: true, ...more })} />`);
  return html`<form method="post" action="/BRSS_ContactUs#caseForm" id="caseForm" class="s26-form" style="display: flex; flex-direction: column; gap: 18px" data-once="Sending...">
<h2 style="margin: 0; font-family: 'Big Shoulders Display', sans-serif; font-weight: 900; font-size: 44px; line-height: 0.9; text-transform: uppercase">Questions? Send us an email</h2>
<p style="margin: 0; font-size: 14px; color: #5C534D"><span class="s26-req">*</span> Required</p>
${messages.length > 0 ? pageMessages(messages) : html`<span></span>`}
${line('email', 'Email', { type: 'email', maxlength: 80, autocomplete: 'email', placeholder: 'yourname@example.com' })}
${line('name', 'Your name', { maxlength: 80, autocomplete: 'name' })}
${line('subject', 'Subject', { maxlength: 255 })}
${field('c-message', 'Message', html`<div><textarea id="c-message" name="message" required maxlength="5000">${v.message}</textarea></div>`)}
<span></span>
${trap('s26-trap')}
<button type="submit" class="s26-btn" style="align-self: flex-start">Send message</button>
<p style="margin: 0; font-size: 14px; color: #5C534D">A manager replies by email. For anything urgent, call (607) 524-3130.</p>
</form>`;
}

const THANKS: Message[] = [{ severity: 'confirm', text: 'Thank you, we will be in touch soon' }];

/** Someone logged in does not have to type who they are. */
export const emptyContact = (me: SiteCustomer | null): Contact => ({ ...NO_CONTACT, email: me?.customer.email ?? '', name: me?.name ?? '' });

export async function sendContact(ctx: BusinessContext, me: SiteCustomer | null, form: FormData): Promise<Html> {
  const v: Contact = { email: text(form, 'email', 80), name: text(form, 'name', 80), subject: text(form, 'subject', 255), message: text(form, 'message', 5000) };
  if (caughtRobot(form)) return contactForm(emptyContact(me), THANKS);
  const problems = [
    !v.email ? 'Email: You must enter a value' : !cleanEmail(v.email) ? 'Email: Invalid Email Address' : null,
    v.name ? null : 'Your name: You must enter a value',
    v.subject ? null : 'Subject: You must enter a value',
    v.message ? null : 'Message: You must enter a value',
  ].filter((p): p is string => p !== null);
  if (problems.length > 0) return contactForm(v, problems.map((p) => ({ severity: 'error', text: p })));
  const saved = await saveMessage(ctx, { email: v.email, name: v.name, subject: v.subject, body: v.message });
  if (saved.status === 'too-many') return contactForm(v, [{ severity: 'error', text: 'We already have several messages from this email in the last hour. Please call us at (607) 524-3130.' }]);
  return contactForm(emptyContact(me), THANKS);
}

// ---- campus move ----------------------------------------------------------------------------------------

const ITEMS = [
  ['itemBoxes', 'Boxes'],
  ['itemSuitcases', 'Suitcases'],
  ['itemFurniture', 'Furniture'],
  ['itemOther', 'Other items'],
] as const;
const EMPTY_MOVE = { moveDate: '', windowStart: '', windowEnd: '', fromRegion: '', fromBuilding: '', fromRoom: '', toRegion: '', toBuilding: '', toRoom: '', itemBoxes: '', itemSuitcases: '', itemFurniture: '', itemOther: '', otherItems: '', needsBoxes: 'No', boxesNeeded: '', contactName: '', contactEmail: '', contactPhone: '', notes: '' };
type Move = typeof EMPTY_MOVE;
type MoveErrors = Partial<Record<'form' | 'date' | 'window' | 'fromRegion' | 'fromBuilding' | 'fromRoom' | 'toRegion' | 'toBuilding' | 'toRoom' | 'items' | 'otherItems' | 'boxes' | 'name' | 'email' | 'phone', string>>;

const CORNELL = 'cornell.edu';
const MOST_BOXES = 500;
const SLOT_MINUTES = Array.from({ length: 29 }, (_, i) => 7 * 60 + i * 30);
const slotValue = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const slotLabel = (m: number) => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')} ${m < 720 ? 'AM' : 'PM'}`;
const slotOf = (value: string) => SLOT_MINUTES.find((m) => slotValue(m) === value) ?? null;

const noticeDays = (settings: BrssSettings) => (settings.enforceMinNotice ? settings.minNoticeDays : 0);
function noticeRule(settings: BrssSettings): string {
  const days = noticeDays(settings);
  return days <= 0 ? 'Choose today or a later date.' : `Choose a date at least ${days}${days === 1 ? ' day' : ' days'} from today.`;
}

const STYLES = raw(`<style type="text/css">
.cmr-form .form-label.req:after, .cmr-form .req-mark { content: " *"; color: #c8102e; font-weight: 700; }
.cmr-form .req-legend { font-size: 12px; color: #52606d; margin: 0; }
.cmr-form .cmr-fields { display: flex; flex-direction: column; gap: 18px; }
.cmr-form .cmr-row { display: flex; flex-wrap: wrap; gap: 12px 14px; }
.cmr-form .cmr-row > div { flex: 1 1 160px; min-width: 0; }
.cmr-form select, .cmr-form textarea, .cmr-form input[type="text"], .cmr-form input[type="email"],
.cmr-form input[type="tel"], .cmr-form input[type="date"] { width: 100%; box-sizing: border-box; max-width: 100%; }
.cmr-form input[type="date"] { height: 46px; border: 2px solid #1A1614; border-radius: 0; padding: 0 10px; font: inherit; background: #FFFFFF; }
.cmr-form input[type="date"].error { border-color: #B31B1B; }
.cmr-form .form-label { display: block; }
.cmr-form label.chbx { display: inline-flex; align-items: center; gap: 8px; font-weight: 600; padding: 0 16px 6px 0; cursor: pointer; }
.cmr-form .cmr-checks { display: flex; flex-wrap: wrap; }
.cmr-form .cmr-radio td { padding: 0 18px 0 0; }
.cmr-form .cmr-radio label { font-weight: 600; padding-left: 6px; }
.cmr-form .errorMsg { margin-top: 6px; font-size: 14px; }
.cmr-form .alert-error { padding: 14px 20px; }
.cmr-form button.btn { display: block; width: 100%; box-sizing: border-box; text-align: center; text-decoration: none; }
</style>`);

const said = (message?: string) => (message ? html`<div class="errorMsg">${message}</div>` : null);

function place(side: 'from' | 'to', title: string, v: Move, e: MoveErrors): Html {
  const [region, building, room] = [v[`${side}Region`], v[`${side}Building`], v[`${side}Room`]];
  const street = isStreetAddressRegion(region);
  const list = (id: string, value: string, none: string, options: readonly string[], error?: string) => html`<select${attrs({ id: `m-${id}`, name: id, class: `cmr-req${error ? ' error' : ''}` })}><option value="">${none}</option>${options.map((o) => html`<option${attrs({ value: o, selected: o === value })}>${o}</option>`)}</select>${said(error)}`;
  const label = (id: string, name: string) => html`<label class="form-label" for="m-${id}" style="font-weight: 600" data-label>${name}</label>`;
  return html`<div data-place="${side}"><div class="form-label req">${title}</div><div class="cmr-row">
<div>${label(`${side}Region`, 'Region')}${list(`${side}Region`, region, 'Choose a region', REGIONS, e[`${side}Region`])}</div>
<div data-building${attrs({ style: street ? 'display: none' : null })}>${label(`${side}Building`, 'Building')}${list(`${side}Building`, building, 'Choose a building', BUILDINGS[region] ?? [], e[`${side}Building`])}</div>
<div data-room>${label(`${side}Room`, street ? 'Street address' : 'Room')}<input${attrs({ type: 'text', id: `m-${side}Room`, name: `${side}Room`, value: room, maxlength: 255, class: `cmr-req${e[`${side}Room`] ? ' error' : ''}` })} />${said(e[`${side}Room`])}</div>
</div></div>`;
}

export function moveForm(settings: BrssSettings, me: SiteCustomer | null, given?: Move, e: MoveErrors = {}): Html {
  const v = given ?? { ...EMPTY_MOVE, contactName: me?.name ?? '', contactEmail: me?.customer.email ?? '', contactPhone: me?.customer.phone ?? '' };
  const times = (name: 'windowStart' | 'windowEnd', label: string) => html`<div><label class="form-label" for="m-${name}" style="font-weight: 600">${label}</label><select${attrs({ id: `m-${name}`, name, class: `cmr-req${e.window ? ' error' : ''}` })}><option value="">Choose a time</option>${SLOT_MINUTES.map((m) => html`<option${attrs({ value: slotValue(m), selected: slotValue(m) === v[name] })}>${slotLabel(m)}</option>`)}</select></div>`;
  const line = (name: 'contactName' | 'contactEmail' | 'contactPhone', label: string, type: string, maxlength: number, autocomplete: string, error?: string) =>
    html`<div><label class="form-label req" for="m-${name}">${label}</label><input${attrs({ type, id: `m-${name}`, name, value: v[name], maxlength, autocomplete, class: `cmr-req${error ? ' error' : ''}` })} />${said(error)}</div>`;
  return html`${STYLES}<div id="cmrPanel" class="s26app cmr-form"><h3 style="margin: 0 0 14px; font-size: 22px; font-weight: 800">Request a move</h3>
<script type="application/json" id="cmr-buildings">${jsonForScript(BUILDINGS)}</script>
<form method="post" action="/BRSS_Services#cmrPanel" novalidate data-move-form><div class="cmr-fields">
<p class="req-legend"><span style="color:#c8102e;font-weight:700">*</span> Required</p>
${e.form ? html`<div class="alert alert-error" role="alert">${e.form}</div>` : null}
<div><label class="form-label req" for="m-moveDate">Move date</label><input${attrs({ type: 'date', id: 'm-moveDate', name: 'moveDate', value: v.moveDate, min: addDays(today(), noticeDays(settings)), class: `cmr-req${e.date ? ' error' : ''}` })} /><div class="form-helper" style="margin-top: 6px">${noticeRule(settings)}</div>${said(e.date)}</div>
<div><div class="form-label req">Preferred time window</div><div class="cmr-row">${times('windowStart', 'From')}${times('windowEnd', 'To')}</div><div class="form-helper" style="margin-top: 6px">Your window must be at least 2 hours.</div>${said(e.window)}</div>
<div class="cmr-fields">${place('from', 'Current building and room', v, e)}${place('to', 'New building and room', v, e)}</div>
<div><div class="form-label req">What needs moving?</div><div class="cmr-checks">${ITEMS.map(([name, label]) => html`<label class="form-label chbx"><input${attrs({ type: 'checkbox', name, value: '1', checked: v[name] === '1', class: 'cmr-item' })} /><span>${label}</span></label>`)}</div>${said(e.items)}
<div data-other style="margin-top: 8px; display: ${v.itemOther === '1' ? 'block' : 'none'}"><label class="form-label req" for="m-otherItems">What other items?</label><input${attrs({ type: 'text', id: 'm-otherItems', name: 'otherItems', value: v.otherItems, maxlength: 255, class: e.otherItems ? 'error' : null })} />${said(e.otherItems)}</div></div>
<div><div class="form-label">Need boxes from us?</div><table class="cmr-radio"><tbody><tr>${['Yes', 'No'].map((answer) => html`<td><input${attrs({ type: 'radio', name: 'needsBoxes', id: `m-needs-${answer}`, value: answer, checked: v.needsBoxes === answer })} /><label for="m-needs-${answer}"> ${answer}</label></td>`)}</tr></tbody></table>
<div class="form-helper" style="margin-top: 6px">Our boxes are 20 x 20 x 20 inches.</div>
<div data-boxes style="margin-top: 8px; max-width: 200px; display: ${v.needsBoxes === 'Yes' ? 'block' : 'none'}"><label class="form-label req" for="m-boxesNeeded">How many?</label><input${attrs({ type: 'text', id: 'm-boxesNeeded', name: 'boxesNeeded', value: v.boxesNeeded, inputmode: 'numeric', pattern: '[0-9]*', maxlength: 4, class: e.boxes ? 'error' : null })} /></div>${said(e.boxes)}</div>
${line('contactName', 'Your name', 'text', 120, 'name', e.name)}
<div class="cmr-row">${line('contactEmail', 'Email', 'email', 80, 'email', e.email)}${line('contactPhone', 'Phone', 'tel', 25, 'tel', e.phone)}</div>
<div><label class="form-label" for="m-notes">Anything else we should know?</label><textarea id="m-notes" name="notes" rows="3" maxlength="1900" placeholder="Stairs, elevator access, fragile or heavy items…">${v.notes}</textarea></div>
${trap('cmr-hp')}
<div><button type="submit" class="btn btn-primary">Request my move</button><p class="small-note" style="margin: 10px 0 0">No payment now. We'll contact you with a quote. See our <a href="/BRSS_PrivacyPolicy" class="link">Privacy Policy</a>.</p></div>
</div></form></div>`;
}

function thanks(v: Move, number: string | null): Html {
  const name = v.contactName.split(/\s+/)[0];
  return html`${STYLES}<div id="cmrPanel" class="s26app cmr-form"><h3 style="margin: 0 0 14px; font-size: 22px; font-weight: 800">Request a move</h3><div role="status">
<p style="margin: 0 0 10px; font-size: 18px; font-weight: 700">Thanks${name ? `, ${name}` : ''}! We got your request${/^\d{4}-\d{2}-\d{2}$/.test(v.moveDate) ? ` for ${fullDay(v.moveDate)}` : ''}.</p>
<p style="margin: 0 0 10px; color: #3F3833">We'll contact you within 1 business day with a quote.</p>
${number ? html`<p style="margin: 0; color: #3F3833">Your request number is <b>${number}</b>. We emailed you a copy.</p>` : null}</div></div>`;
}

/** 10 digits (US), 11 starting with 1, or an international number with +. */
function phoneLooksRight(phone: string): boolean {
  if (!/^[0-9+()\-.\s]+$/.test(phone)) return false;
  const digits = phone.replace(/\D/g, '');
  return phone.startsWith('+') ? digits.length >= 8 && digits.length <= 15 : digits.length === 10 || (digits.length === 11 && digits.startsWith('1'));
}

function checkPlace(side: 'from' | 'to', v: Move): MoveErrors {
  const region = v[`${side}Region`];
  if (!(REGIONS as readonly string[]).includes(region)) return { [`${side}Region`]: 'Choose a region.' };
  const street = isStreetAddressRegion(region);
  return {
    ...(street || (BUILDINGS[region] ?? []).includes(v[`${side}Building`]) ? {} : { [`${side}Building`]: 'Choose a building.' }),
    ...(v[`${side}Room`] ? {} : { [`${side}Room`]: street ? 'Enter the street address.' : 'Enter the room.' }),
  };
}

function checkWindow(v: Move): string | undefined {
  const [start, end] = [slotOf(v.windowStart), slotOf(v.windowEnd)];
  if (start === null || end === null) return 'Choose a start and an end time.';
  if (end <= start) return 'The end time must be after the start time.';
  return end - start < 120 ? 'Your window must be at least 2 hours.' : undefined;
}

export function checkMove(v: Move, settings: BrssSettings): MoveErrors {
  const realDay = /^\d{4}-\d{2}-\d{2}$/.test(v.moveDate) && !Number.isNaN(Date.parse(`${v.moveDate}T12:00:00Z`));
  const boxes = /^\d{1,4}$/.test(v.boxesNeeded) ? Number(v.boxesNeeded) : 0;
  const found: MoveErrors = {
    date: !realDay ? 'Choose a move date.' : v.moveDate < addDays(today(), noticeDays(settings)) ? noticeRule(settings) : undefined,
    window: checkWindow(v),
    ...checkPlace('from', v),
    ...checkPlace('to', v),
    items: ITEMS.some(([name]) => v[name] === '1') ? undefined : 'Tick at least one.',
    otherItems: v.itemOther === '1' && !v.otherItems ? 'Tell us what the other items are.' : undefined,
    boxes: v.needsBoxes === 'Yes' && (boxes < 1 || boxes > MOST_BOXES) ? 'Enter how many boxes you need (a whole number, 1 or more).' : undefined,
    name: v.contactName ? undefined : 'Enter your name.',
    email: !v.contactEmail ? 'Enter your email.' : cleanEmail(v.contactEmail) ? undefined : `Enter a valid email, like name@${CORNELL}.`,
    phone: !v.contactPhone ? 'Enter your phone number.' : phoneLooksRight(v.contactPhone) ? undefined : 'Enter a valid phone number, like (607) 555-0123.',
  };
  return Object.fromEntries(Object.entries(found).filter(([, message]) => message)) as MoveErrors;
}

function placeText(v: Move, side: 'from' | 'to'): string {
  const [region, building, room] = [v[`${side}Region`], v[`${side}Building`], v[`${side}Room`]];
  return isStreetAddressRegion(region) ? `${room} (${region})` : `${building}, room ${room} (${region})`;
}

function asRequest(v: Move, me: SiteCustomer | null): WebMoveRequest {
  const items = ITEMS.filter(([name]) => v[name] === '1').map(([, label]) => label).join(', ');
  return {
    contactName: v.contactName,
    contactEmail: v.contactEmail,
    contactPhone: v.contactPhone,
    fromPlace: placeText(v, 'from'),
    toPlace: placeText(v, 'to'),
    moveDate: v.moveDate,
    details: [
      ['Time window', `${slotLabel(slotOf(v.windowStart)!)} to ${slotLabel(slotOf(v.windowEnd)!)}`],
      ['What needs moving', v.itemOther === '1' ? `${items} (other: ${v.otherItems})` : items],
      ['Boxes from us', v.needsBoxes === 'Yes' ? `Yes, ${Number(v.boxesNeeded)}` : 'No'],
    ],
    notes: blankToNull(v.notes, 1900),
    customerId: me?.customer.id ?? null,
  };
}

export async function sendMove(ctx: BusinessContext, settings: BrssSettings, me: SiteCustomer | null, form: FormData): Promise<Html> {
  const v = Object.fromEntries(Object.keys(EMPTY_MOVE).map((name) => [name, text(form, name, name === 'notes' ? 1900 : 255)])) as Move;
  if (caughtRobot(form)) return thanks(v, null);
  const errors = checkMove(v, settings);
  if (Object.keys(errors).length > 0) return moveForm(settings, me, v, errors);
  const saved = await saveMoveRequest(ctx, asRequest(v, me));
  if (saved.status === 'too-many') return moveForm(settings, me, v, { form: "We already have 3 requests from this email in the last hour. Please call or text us at (607) 524-3130 and we'll sort it out." });
  return thanks(v, saved.number);
}
