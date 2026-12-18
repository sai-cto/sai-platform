/**
 * Log in, reset and set a password (the public template), "Create your account" and "User Settings"
 * (the customer template). The rules are in accounts.ts.
 */
import type { BusinessContext } from '@/core/tenancy/context';
import { AFFILIATIONS, COLLEGES, REFERRERS } from '../constants';
import { CODE_SENT, GENDERS, LINK_OVER, changeEmail, classYears, customerForToken, requestEmailChange, requestSignUpCode, signUp, updateDetails, type PersonalDetails, type SignUpForm, type SiteCustomer, BAD_CODE } from './accounts';
import { input, pageMessages, select, type Message } from './forms';
import { attrs, html, type Html } from './html';
import { errorAnswer, type Answer } from './ordering';

const H = (size: string, line = '0.86') => `margin: 0; font-family: 'Big Shoulders Display', sans-serif; font-weight: 900; font-size: ${size}; line-height: ${line}; text-transform: uppercase`;
const FORM = 'display: flex; flex-direction: column; gap: 18px';
const FIELD = 'display: flex; flex-direction: column; gap: 6px';
const CARD = 'background: #FFFFFF; border: 2px solid #1A1614; box-shadow: 10px 10px 0 #C9A47E; padding: 32px';
const errors = (texts: string[]): Html => pageMessages(texts.map((text): Message => ({ severity: 'error', text })));

/** The old pages had two invisible pieces in these forms; each still takes up one space between fields. */
const GAP = html`<span></span>`;

const usernameField = (value: string) => html`<input${attrs({ type: 'text', id: 'username', name: 'username', value, autocomplete: 'username', autocapitalize: 'off', spellcheck: 'false', maxlength: 200 })} />`;
const passwordField = (id: string, autocomplete: string) => html`<input${attrs({ type: 'password', id, name: id, value: '', autocomplete, maxlength: 200 })} />`;

export function loginPage(o: { username?: string; startUrl: string; problem?: string | null }): Html {
  const row = (label: string, content: Html) => html`<div style="display: grid; grid-template-columns: 120px minmax(0, 1fr); gap: 16px; padding: 16px 0; border-bottom: 1px solid #1A1614"><span style="font-weight: 700; color: #5C534D">${label}</span>${content}</div>`;
  return html`<section style="background: #FBF8F2">
<div style="max-width: 1240px; margin: 0 auto; padding: 72px 32px 96px; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 64px; align-items: start">
<div style="display: flex; flex-direction: column; gap: 22px">
<h1 style="${H('clamp(56px, 7vw, 104px)')}">Welcome back</h1>
<p style="margin: 0; font-size: 18px; color: #3F3833; max-width: 30rem">Log in to book a pickup, schedule your delivery, reschedule an appointment or see what you have in storage.</p>
<div style="display: flex; flex-direction: column; border-top: 3px solid #1A1614">
${row('New here?', html`<a href="/BRSS_SelfRegistration" style="font-weight: 800">Create an account</a>`)}
${row('Need help?', html`<span><a href="tel:+16075243130" style="font-weight: 800">(607) 524-3130</a> or <a href="mailto:brss@studentagencies.com" style="font-weight: 800">brss@<wbr>studentagencies.com</a></span>`)}
</div>
</div>
<div style="${CARD}">
<form method="post" action="/BRSS_Login" class="s26-form" style="${FORM}">
<input type="hidden" name="startURL" value="${o.startUrl}" />
<h2 style="${H('44px', '0.9')}">Log in</h2>
${o.problem ? errors([o.problem]) : GAP}${GAP}
<div style="${FIELD}"><label for="username">Username</label>${usernameField(o.username ?? '')}<span style="font-size: 14px; color: #5C534D">Usually the email you signed up with.</span></div>
<div style="${FIELD}"><label for="password">Password</label>${passwordField('password', 'current-password')}</div>
<input type="submit" value="Log in" class="s26-btn" style="align-self: stretch" />
<a href="/BRSS_ForgotPassword" style="font-weight: 700">Forgot your password?</a>
</form>
</div>
</div>
</section>`;
}

const single = (title: string, intro: string, content: Html): Html => html`<section style="background: #FBF8F2">
<div style="max-width: 640px; margin: 0 auto; padding: 72px 32px 96px; display: flex; flex-direction: column; gap: 24px">
<h1 style="${H('clamp(48px, 6vw, 80px)', '0.88')}">${title}</h1>
<p style="margin: 0; font-size: 18px; color: #3F3833">${intro}</p>
<div style="${CARD}">${content}</div>
</div>
</section>`;

const BACK = html`<a href="/BRSS_Login" style="font-weight: 700">Back to log in</a>`;

export function forgotPasswordPage(o: { username?: string; sent: boolean; problem?: string | null }): Html {
  return single(
    'Reset your password',
    'Enter your username and we will email you a link to set a new password.',
    html`<form method="post" action="/BRSS_ForgotPassword" class="s26-form" style="${FORM}">${
      o.sent
        ? html`<div role="status" style="display: flex; flex-direction: column; gap: 14px"><h2 style="${H('40px', '0.9')}">Check your email</h2>
<p style="margin: 0">If <b>${o.username}</b> matches an account, we have emailed a link to set a new password. It can take a few minutes, so check your spam folder too.</p>${BACK}</div>`
        : html`${o.problem ? errors([o.problem]) : GAP}${GAP}<div style="${FIELD}"><label for="username">Username</label>${usernameField(o.username ?? '')}</div>
<input type="submit" value="Send reset link" class="s26-btn" style="align-self: flex-start" />${BACK}`
    }</form>`,
  );
}

/** Where the emailed link goes. (The old site used Salesforce's own plain page here.) */
export function changePasswordPage(o: { token: string; works: boolean; problem?: string | null }): Html {
  return single(
    'Set a new password',
    'Use at least 8 characters, with letters and numbers.',
    html`<form method="post" action="/ChangePassword" class="s26-form" style="${FORM}">${
      o.works
        ? html`<input type="hidden" name="token" value="${o.token}" />${o.problem ? errors([o.problem]) : null}
<div style="${FIELD}"><label for="password">New password</label>${passwordField('password', 'new-password')}</div>
<div style="${FIELD}"><label for="confirmPassword">Verify new password</label>${passwordField('confirmPassword', 'new-password')}</div>
<input type="submit" value="Change password" class="s26-btn" style="align-self: flex-start" />`
        : html`${errors([LINK_OVER])}<a href="/BRSS_ForgotPassword" style="font-weight: 700">Send me a new link</a>${BACK}`
    }</form>`,
  );
}

// ---- fields of both customer forms -------------------------------------------------------------------

const label = (text: string | Html) => html`<div class="form-label">${text}</div>`;
const text = (name: string, title: string, value: string, options: Parameters<typeof input>[3] = {}) => html`<div class="col12">${label(title)}<div class="form-stretch">${input(name, value, {}, { label: title, ...options })}</div></div>`;
/** A value from long ago that is no longer offered stays in the list, so saving does not need a change. */
const withCurrent = (list: readonly string[], value: string) => (value && !list.includes(value) ? [value, ...list] : list);

function personFields(v: PersonalDetails, yearLabel: string, years: string[]): Html {
  return html`<div class="form-heading">Personal Information</div>
<div class="form-group colpane two-cols">${text('firstName', 'First Name', v.firstName, { maxlength: 40, autocomplete: 'given-name' })}${text('lastName', 'Last Name', v.lastName, { maxlength: 80, autocomplete: 'family-name' })}</div>
<div class="form-group colpane two-cols"><div class="col12">${label('Gender')}<div class="form-stretchmax">${select('gender', v.gender, GENDERS, {}, { label: 'Gender' })}</div></div>${text('phone', 'Phone', v.phone, { type: 'tel', maxlength: 40, autocomplete: 'tel' })}</div>
<br /><br />
<div class="form-heading">Education</div>
<div class="form-group colpane two-cols"><div class="col12">${label('College')}<div class="form-stretch">${select('college', v.college, withCurrent(COLLEGES, v.college), {}, { label: 'College' })}</div></div>
<div class="col12 colpane two-cols"><div class="col12">${label('Cornell Affiliation')}<div class="form-stretch">${select('affiliation', v.affiliation, withCurrent(AFFILIATIONS, v.affiliation), {}, { label: 'Cornell Affiliation' })}</div></div>
<div class="col12">${label(yearLabel)}<div class="form-stretch">${select('classYear', v.classYear, withCurrent(years, v.classYear), {}, { label: yearLabel })}</div></div></div></div>`;
}

const marketing = (checked: boolean): Html => html`<label for="smsMarketing" class="form-label chbx"><input${attrs({ type: 'checkbox', id: 'smsMarketing', name: 'smsMarketing', value: '1', checked })} /><span class="overflow">Yes, send me marketing texts from Student Agencies, Inc. about BRSS products, services and discounts. Message frequency varies. Msg &amp; data rates may apply. Reply STOP to cancel, HELP for help. Consent is not a condition of purchase.</span></label>
<div class="form-helper">We never sell your personal information. We share it only with the companies that help us provide the service, such as FedEx for shipping and Stripe for payments. See our <a href="/BRSS_PrivacyPolicy" target="_blank">Privacy Policy</a>.</div>`;

const value = (form: FormData, name: string): string => {
  const given = form.get(name);
  return typeof given === 'string' ? given.slice(0, 300) : '';
};
const detailsFrom = (form: FormData): PersonalDetails => ({
  firstName: value(form, 'firstName'),
  lastName: value(form, 'lastName'),
  gender: value(form, 'gender'),
  phone: value(form, 'phone'),
  college: value(form, 'college'),
  affiliation: value(form, 'affiliation'),
  classYear: value(form, 'classYear'),
  smsMarketing: form.get('smsMarketing') === '1',
});

const testCodeNote = (code: string | null): Message[] => (code ? [{ severity: 'info', text: `Test site: email is not set up here, so this is the code: ${code}` }] : []);

// ---- sign-up ---------------------------------------------------------------------------------------------

const NOBODY: PersonalDetails = { firstName: '', lastName: '', gender: '', phone: '', college: '', affiliation: '', classYear: '', smsMarketing: false };

const emailStep = (): Html => html`<form method="post" action="/BRSS_SelfRegistration">${pageMessages([])}
<div class="form-group colpane two-cols"><div class="form-group col12">${label('Enter your email')}<div class="form-stretch">${input('email', '', {}, { type: 'email', maxlength: 80, autocomplete: 'email', label: 'Enter your email' })}</div></div></div>
<br /><br /><a href="#" class="btn btn-primary" data-action="code" data-main>Request Confirmation Code</a></form>`;

const detailsStep = (email: string, testCode: string | null): Html => html`<form method="post" action="/BRSS_SelfRegistration">${pageMessages([{ severity: 'confirm', text: CODE_SENT }, ...testCodeNote(testCode)])}
<div class="form-group colpane two-cols"><div class="col12">${label('Email/Username')}<div class="form-stretch"><input type="text" name="email" value="${email}" readonly aria-label="Email/Username" /></div></div>${text('code', 'Confirmation Code', '', { maxlength: 20, autocomplete: 'one-time-code', inputmode: 'numeric' })}</div>
<div class="form-group colpane two-cols"><div class="col12">${label('Password')}<div class="form-stretch">${input('password', '', {}, { type: 'password', maxlength: 200, autocomplete: 'new-password', label: 'Password' })}</div></div>
<div class="col12">${label(html`&nbsp;`)}<div class="form-stretch">${input('confirmPassword', '', {}, { type: 'password', maxlength: 200, autocomplete: 'new-password', label: 'Confirm Password' })}<div class="form-helper">Confirm Password</div></div></div></div>
<br /><br />${personFields(NOBODY, 'Class Year', classYears())}
<div class="form-group colpane two-cols">${text('major', 'Major', '', { maxlength: 80, placeholder: 'e.g. Biology, or Undecided' })}</div>
<br /><br />
<div class="form-heading">Marketing</div>
<div class="form-group colpane two-cols"><div class="col12">${label('How you found out about us')}<div class="form-stretch">${select('referrer', '', REFERRERS, {}, { label: 'How you found out about us' })}</div></div><div class="col12 marketing-opt-in">${marketing(false)}</div></div>
<br /><br /><a href="#" class="btn btn-primary" data-action="register" data-main>Complete Registration</a></form>`;

export function registrationPage(): Html {
  return html`<section class="registration" style="background: #FBF8F2">
<div style="max-width: 860px; margin: 0 auto; padding: 72px 32px 96px; display: flex; flex-direction: column; gap: 24px">
<h1 style="${H('clamp(48px, 6vw, 80px)')}">Create your account</h1>
<p style="margin: 0; font-size: 18px; color: #3F3833">We will email you a code to confirm your address, then you can set a password and book.</p>
<div style="${CARD}" data-region="account">${emailStep()}</div>
</div>
</section>`;
}

export type SignedIn = { token: string; expiresAt: Date };

export async function registrationAction(ctx: BusinessContext, form: FormData, action: string): Promise<{ answer: Answer; signedIn?: SignedIn }> {
  if (action === 'code') {
    const { email, testCode } = await requestSignUpCode(ctx, value(form, 'email'));
    return { answer: { html: detailsStep(email, testCode).text } };
  }
  const given: SignUpForm = { ...detailsFrom(form), email: value(form, 'email'), code: value(form, 'code'), password: value(form, 'password'), confirmPassword: value(form, 'confirmPassword'), major: value(form, 'major'), referrer: value(form, 'referrer') };
  const result = await signUp(ctx, given);
  // Only the message is redrawn, so nothing the customer typed is lost.
  if (!result.ok) return { answer: errorAnswer([result.message]) };
  return { answer: { redirect: '/BRSS_OrdersDashboard?welcome=1' }, signedIn: result };
}

// ---- User Settings -------------------------------------------------------------------------------------------

type View = 'details' | 'email' | 'confirm' | 'changed';
/** Alumni too: every year of the old list. */
const ALL_YEARS = [...Array.from({ length: 36 }, (_, i) => String(2015 + i)), 'N/A'];

const current = ({ customer, profile }: SiteCustomer): PersonalDetails => ({
  firstName: customer.firstName ?? '',
  lastName: customer.lastName ?? '',
  gender: profile?.gender ?? '',
  phone: customer.phone ?? '',
  college: profile?.college ?? '',
  affiliation: profile?.affiliation ?? '',
  classYear: profile?.classYear ?? '',
  smsMarketing: profile?.smsMarketingOptIn ?? false,
});

function settingsForm(me: SiteCustomer, view: View, messages: Message[], newEmail = ''): Html {
  const link = (target: View, title: string, active: boolean) => html`<div class="sidebar-link"><a href="#" class="link ${active ? 'active' : ''}" data-action="view" data-arg="${target}">${title}</a></div>`;
  const row = (title: string, content: Html) => html`<div class="form-group">${label(title)}<div class="form-stretch">${content}</div></div>`;
  const narrow = (content: Html, action: string, button: string) => html`<div class="colpane responsive"><div class="col12">${content}</div></div><br /><br /><a href="#" class="btn btn-primary" data-action="${action}" data-main>${button}</a>`;
  const body = {
    details: () => html`${personFields(current(me), 'Graduation Year', ALL_YEARS)}<br /><br /><div class="form-heading">Marketing</div><div class="form-group">${marketing(current(me).smsMarketing)}</div><br /><br /><a href="#" class="btn btn-primary" data-action="save" data-main>Save</a>`,
    email: () => narrow(html`${row('Current Email', html`${me.customer.email}`)}${row('New Email', input('email', newEmail, {}, { type: 'email', maxlength: 80, label: 'New Email' }))}`, 'code', 'Request Confirmation Code'),
    confirm: () => narrow(html`${row('New Email', html`<input type="text" name="email" value="${newEmail}" readonly aria-label="New Email" />`)}${row('Confirmation Code', input('code', '', {}, { maxlength: 20, inputmode: 'numeric', autocomplete: 'one-time-code', label: 'Confirmation Code' }))}`, 'changeEmail', 'Change Email'),
    changed: () => html``,
  }[view]();
  return html`<form method="post" action="/BRSS_UserSettings"><div class="clearfix">
<div class="sidebar"><div class="sidebar-nav">${link('details', 'User Details', view === 'details')}${link('email', 'Change Email', view !== 'details')}</div></div>
<div class="overflow">${pageMessages(messages)}${body}</div></div></form>`;
}

export const settingsPage = (me: SiteCustomer): Html => html`<div class="main settings"><div class="wrapper"><h1>User Settings</h1><div data-region="settings">${settingsForm(me, 'details', [])}</div></div></div>`;

const confirm = (message: string): Message[] => [{ severity: 'confirm', text: message }];

/** `fresh` reads the customer again after a change, so the form shows what was saved. */
export async function settingsAction(me: SiteCustomer, form: FormData, action: string, fresh: () => ReturnType<typeof customerForToken>): Promise<Answer> {
  const drawn = (who: SiteCustomer, view: View, messages: Message[], email = ''): Answer => ({ html: settingsForm(who, view, messages, email).text });
  if (action === 'save') {
    await updateDetails(me, detailsFrom(form));
    return drawn((await fresh()) ?? me, 'details', confirm('Your details have been successfully updated.'));
  }
  if (action === 'code') {
    const { email, testCode } = await requestEmailChange(me, value(form, 'email'));
    return drawn(me, 'confirm', [...confirm(CODE_SENT), ...testCodeNote(testCode)], email);
  }
  if (action === 'changeEmail') {
    if (!(await changeEmail(me, value(form, 'email'), value(form, 'code')))) return errorAnswer([BAD_CODE]);
    return drawn((await fresh()) ?? me, 'changed', confirm('Your email has been successfully updated.'));
  }
  return drawn(me, form.get('arg') === 'email' ? 'email' : 'details', []);
}
