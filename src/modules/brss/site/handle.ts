/**
 * Answers every address of the customer website (src/app/site). The addresses are those of
 * bigredboxes.com, in any mix of capitals, so old links and bookmarks keep working.
 *
 * Every POST must come from the site's own pages (the browser's Origin header), is limited in size
 * and per address, and answers the customer pages' script with JSON (ordering.ts › Answer).
 */
import { after } from 'next/server';
import { withScope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { logServerError } from '@/core/health/errors';
import { rateLimiter } from '@/core/http/public-door';
import type { BusinessContext } from '@/core/tenancy/context';
import { P } from '../permissions';
import { loadCatalog } from '../services/catalog';
import { loadSettings } from '../services/settings';
import { changePasswordPage, forgotPasswordPage, loginPage, registrationAction, registrationPage, settingsAction, settingsPage, type SignedIn } from './account-pages';
import { customerForToken, logIn, logOut, requestPasswordReset, resetLinkWorks, setPasswordFromLink, siteContext, type SiteCustomer } from './accounts';
import { bookingAction, bookingPage } from './booking';
import { siteEnvironment, siteOrigin } from './config';
import { contentFile, filled, type ContentName } from './content';
import { editAppointmentAction, editAppointmentPage, loadVisit } from './edit-appointment';
import { calculatorData } from './estimates';
import { pageMessages } from './forms';
import { html, jsonForScript, raw, type Html } from './html';
import { conversion, customerPage, publicPage, type Viewer } from './layout';
import { PAGE_TITLE, dashboardPage } from './my-orders';
import { loadDetails, orderDetailsAction, orderDetailsPage } from './order-details';
import { errorAnswer, loadOrderData, placesScript, type Answer } from './ordering';
import { contactForm, emptyContact, moveForm, sendContact, sendMove } from './public-forms';
import { smallOrderAction, smallOrderPage, smallTitle, type SmallKind } from './small-orders';
import { loadUpcomingBlocked } from './visit-rules';

const MINUTE = 60_000;
const MOST_BYTES = 200_000;
/** Per address. Generous: a whole dorm can share one. */
const tooManyPosts = rateLimiter(400, 5 * MINUTE);
const tooManyLogins = rateLimiter(60, 5 * MINUTE);
const tooManyEmails = rateLimiter(40, 60 * MINUTE);
const tooManyOrders = rateLimiter(60, 10 * MINUTE);

const HOME = '/BRSS_OrdersDashboard';
const MAPS = 'https://www.google.com/maps/place/Big+Red+Shipping+%26+Storage/@42.4421178,-76.4849973,17z';

type Visit = { request: Request; url: URL; path: string; ctx: BusinessContext; me: SiteCustomer | null; viewer: Viewer; form: FormData | null };

// ---- cookies and headers ---------------------------------------------------------------------------

const secure = () => siteOrigin().startsWith('https:');
/** The __Host- prefix makes browsers refuse it from any other host, or without https. */
const cookieName = () => (secure() ? '__Host-brss' : 'brss');

function sessionToken(request: Request): string | undefined {
  const wanted = `${cookieName()}=`;
  const found = (request.headers.get('cookie') ?? '').split(';').map((c) => c.trim()).find((c) => c.startsWith(wanted));
  return found?.slice(wanted.length);
}

/** No expiry date, as on the old site: closing the browser ends it. The server has its own limits (accounts.ts). */
const sessionCookie = (token: string | null): string => `${cookieName()}=${token ?? ''}; Path=/; HttpOnly; SameSite=Lax${secure() ? '; Secure' : ''}${token ? '' : '; Max-Age=0'}`;

const GOOGLE = 'https://www.googletagmanager.com https://www.google-analytics.com https://googleads.g.doubleclick.net https://www.googleadservices.com https://www.google.com';
const POLICY = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' https://js.stripe.com ${GOOGLE}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://maxcdn.bootstrapcdn.com",
  "font-src 'self' https://fonts.gstatic.com https://maxcdn.bootstrapcdn.com",
  "img-src 'self' data: https:",
  `connect-src 'self' https://api.stripe.com ${GOOGLE} https://*.google-analytics.com`,
  `frame-src https://js.stripe.com https://hooks.stripe.com https://www.googletagmanager.com https://td.doubleclick.net`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const headers = (type: string, more: Record<string, string> = {}): Headers =>
  new Headers({
    'Content-Type': type,
    'Cache-Control': 'private, no-store',
    'Content-Security-Policy': POLICY,
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...(secure() ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
    ...(siteEnvironment() === 'live' ? {} : { 'X-Robots-Tag': 'noindex' }),
    ...more,
  });

const page = (body: string, status = 200): Response => new Response(body, { status, headers: headers('text/html; charset=utf-8') });
const json = (answer: unknown, status = 200, cookie?: string): Response => new Response(JSON.stringify(answer), { status, headers: headers('application/json', cookie ? { 'Set-Cookie': cookie } : {}) });
const goTo = (location: string, cookie?: string): Response => new Response(null, { status: 303, headers: headers('text/plain', { Location: location, ...(cookie ? { 'Set-Cookie': cookie } : {}) }) });

/** Where to go after logging in: a page of this site, never another address. */
export function safeStart(given: string | null | undefined): string {
  if (!given || !given.startsWith('/') || /[\\\s]/.test(given) || given.startsWith('//')) return HOME;
  try {
    const url = new URL(given, 'https://site.invalid');
    return url.origin === 'https://site.invalid' && !/^\/(logout|secur|brss_login|login)/i.test(url.pathname) ? `${url.pathname}${url.search}` : HOME;
  } catch {
    return HOME;
  }
}

// ---- requests ------------------------------------------------------------------------------------------

/** Forms are only taken from the site's own pages. Every current browser sends Origin with a POST. */
export function fromOwnPage(request: Request): boolean {
  const origin = request.headers.get('origin');
  return origin !== null && origin.replace(/\/$/, '').toLowerCase() === new URL(siteOrigin() || 'http://nowhere.invalid').origin;
}

async function readForm(request: Request): Promise<FormData> {
  if (!(request.headers.get('content-type') ?? '').startsWith('application/x-www-form-urlencoded')) throw new ValidationError('Please reload the page and try again.');
  if (Number(request.headers.get('content-length') ?? 0) > MOST_BYTES) throw new ValidationError('That is too much text. Please shorten it.');
  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for (let part = await reader?.read(); part && !part.done; part = await reader!.read()) {
    size += part.value.byteLength;
    if (size > MOST_BYTES) throw new ValidationError('That is too much text. Please shorten it.');
    text += decoder.decode(part.value, { stream: true });
  }
  const form = new FormData();
  for (const [name, value] of new URLSearchParams(text + decoder.decode())) form.append(name, value);
  return form;
}

/** After the answer has gone, so how long it took says nothing about the email address. */
async function later(work: () => Promise<void>): Promise<void> {
  const safely = () => work().catch((error: unknown) => logServerError(error, { source: 'brss-site', path: 'after' }));
  try {
    after(safely);
  } catch {
    await safely(); // outside a request (tests)
  }
}

// ---- the public pages --------------------------------------------------------------------------------------

type Static = { content: ContentName; title: string; path: string; strip?: boolean; funnel?: boolean };
const STATIC: Record<string, Static> = {
  '': { content: 'home', title: 'Cornell storage, shipping and Pre-Arrival', path: '/BRSS_Home', strip: true },
  brss_home: { content: 'home', title: 'Cornell storage, shipping and Pre-Arrival', path: '/BRSS_Home', strip: true },
  brss_services: { content: 'services', title: 'Services', path: '/BRSS_Services', funnel: true },
  brss_pricing: { content: 'pricing', title: 'Pricing', path: '/BRSS_Pricing', funnel: true },
  brss_faq: { content: 'faq', title: 'FAQ', path: '/BRSS_FAQ' },
  brss_aboutus: { content: 'about', title: 'About Us', path: '/BRSS_AboutUs' },
  brss_contactus: { content: 'contact', title: 'Contact Us', path: '/BRSS_ContactUs' },
  brss_employments: { content: 'jobs', title: 'Jobs', path: '/BRSS_Employments' },
  brss_privacypolicy: { content: 'privacy', title: 'Privacy Policy', path: '/BRSS_PrivacyPolicy' },
  brss_termsandconditions: { content: 'terms', title: 'Terms and Conditions', path: '/BRSS_TermsAndConditions' },
};

const settingsOf = (ctx: BusinessContext) => withScope(ctx, P.ordersRead, loadSettings);

/** What the server puts into a page's wording: the calculator's prices and the two forms. */
async function slots(v: Visit, content: ContentName): Promise<{ slots: Record<string, Html>; head?: Html; scripts?: boolean }> {
  if (content === 'pricing') {
    const prices = await withScope(v.ctx, P.ordersRead, async (s) => calculatorData({ catalog: await loadCatalog(s), settings: await loadSettings(s) }));
    return { slots: { calculator: raw(filled('calculator', { prices: jsonForScript(prices) })) } };
  }
  if (content === 'contact') return { slots: { form: v.form ? await sendContact(v.ctx, v.me, v.form) : contactForm(emptyContact(v.me)) }, scripts: true };
  if (content === 'services') {
    const settings = await settingsOf(v.ctx);
    return { slots: { 'campus-move': v.form ? await sendMove(v.ctx, settings, v.me, v.form) : moveForm(settings, v.me) }, head: raw('<link rel="stylesheet" href="/brss/site/app.css" />'), scripts: true };
  }
  return { slots: {} };
}

async function staticPage(v: Visit, def: Static): Promise<Response> {
  if (v.form && def.content !== 'contact' && def.content !== 'services') return notFound(v);
  const filling = await slots(v, def.content);
  return page(publicPage({ title: def.title, viewer: v.viewer, path: def.path, strip: def.strip, head: filling.head, scripts: filling.scripts, content: [raw(filled(def.content, filling.slots)), def.funnel ? conversion('funnel') : null] }));
}

const notFound = (v: Pick<Visit, 'viewer'>): Response => page(publicPage({ title: 'Page not found', viewer: v.viewer, path: '/BRSS_FileNotFound', content: raw(contentFile('not-found')) }), 404);

const open = (v: Visit, title: string, content: Html, status = 200, untracked = false) => page(publicPage({ title, viewer: v.viewer, path: v.path, content, untracked }), status);

const message = (error: unknown): string => {
  if (error instanceof ValidationError) return error.message;
  throw error;
};

// ---- logging in --------------------------------------------------------------------------------------------

async function login(v: Visit): Promise<Response> {
  const startUrl = safeStart(v.form ? String(v.form.get('startURL') ?? '') : v.url.searchParams.get('startURL'));
  if (!v.form) return v.me ? goTo(startUrl) : open(v, 'Log in', loginPage({ startUrl }));
  const username = String(v.form.get('username') ?? '');
  const refuse = (problem: string, status: number) => open(v, 'Log in', loginPage({ username, startUrl, problem }), status);
  if (tooManyLogins(v.request)) return refuse('Too many tries from your network. Please wait a few minutes and try again.', 429);
  const result = await logIn(v.ctx, username, String(v.form.get('password') ?? ''));
  if (!result.ok) return refuse(result.message, 401);
  await logOut(v.ctx, sessionToken(v.request)); // a session left in this browser ends
  return goTo(startUrl, sessionCookie(result.token));
}

async function logout(v: Visit): Promise<Response> {
  await logOut(v.ctx, sessionToken(v.request));
  return goTo('/BRSS_Home', sessionCookie(null));
}

async function forgot(v: Visit): Promise<Response> {
  const draw = (o: Parameters<typeof forgotPasswordPage>[0]) => open(v, 'Reset your password', forgotPasswordPage(o));
  if (!v.form) return draw({ sent: false });
  const username = String(v.form.get('username') ?? '').trim().slice(0, 200);
  if (!username) return draw({ sent: false, problem: 'Please enter your username.' });
  if (tooManyEmails(v.request)) return draw({ username, sent: false, problem: 'Too many requests from your network. Please try again in an hour, or call us.' });
  await later(() => requestPasswordReset(v.ctx, username));
  return draw({ username, sent: true });
}

async function changePassword(v: Visit): Promise<Response> {
  const title = 'Set a new password';
  const token = String((v.form ? v.form.get('token') : v.url.searchParams.get('token')) ?? '').slice(0, 100);
  const draw = (o: { works: boolean; problem?: string }, status: number) => open(v, title, changePasswordPage({ token, ...o }), status, true);
  if (!v.form) return draw({ works: await resetLinkWorks(v.ctx, token) }, 200);
  if (tooManyLogins(v.request)) return draw({ works: true, problem: 'Too many tries from your network. Please wait a few minutes and try again.' }, 429);
  try {
    const session = await setPasswordFromLink(v.ctx, token, String(v.form.get('password') ?? ''), String(v.form.get('confirmPassword') ?? ''));
    return goTo(HOME, sessionCookie(session.token));
  } catch (error) {
    const problem = message(error);
    return draw({ works: await resetLinkWorks(v.ctx, token), problem }, 400);
  }
}

// ---- the customer pages --------------------------------------------------------------------------------------

type Member = Visit & { me: SiteCustomer };
type Drawn = { title: string; content: Html | (Html | null)[] };
type MemberPage = { get: (v: Member) => Promise<Drawn>; post?: (v: Member, form: FormData, action: string) => Promise<Answer> };

const small = (kind: SmallKind): MemberPage => ({
  get: async (v) => ({ title: smallTitle(kind), content: [smallOrderPage(kind, await loadOrderData(v.me)), placesScript()] }),
  post: async (v, form, action) => smallOrderAction(kind, v.me, form, action, await loadOrderData(v.me)),
});
const idOf = (v: Visit) => v.url.searchParams.get('id');
const RECEIVED = ['shipping', 'storage', 'shipping/storage'];

const MEMBERS: Record<string, MemberPage> = {
  brss_ordersdashboard: { get: async (v) => ({ title: PAGE_TITLE, content: await dashboardPage(v.me, v.url.searchParams) }) },
  brss_orderdetails: {
    get: async (v) => {
      const data = await loadDetails(v.me, idOf(v), await loadOrderData(v.me));
      return { title: data ? `Order: ${data.order.orderNumber} — ${PAGE_TITLE}` : PAGE_TITLE, content: [orderDetailsPage(data), placesScript(), conversion('order')] };
    },
    post: async (v, form, action) => {
      const data = await loadDetails(v.me, idOf(v), await loadOrderData(v.me));
      return data ? orderDetailsAction(v.me, form, action, data) : { redirect: HOME };
    },
  },
  brss_editappointment: {
    get: async (v) => {
      const data = await loadVisit(v.me, idOf(v), await loadOrderData(v.me));
      return { title: `Reschedule or cancel: ${data?.visit.appointmentNumber ?? ''}`, content: [editAppointmentPage(data, v.url.searchParams.get('returnPageCode') === '1'), placesScript()] };
    },
    post: async (v, form, action) => {
      const data = await loadVisit(v.me, idOf(v), await loadOrderData(v.me));
      return data ? editAppointmentAction(v.me, form, action, data) : { redirect: HOME };
    },
  },
  brss_createcomplexorder: {
    get: async () => ({ title: 'Create Shipping/Storage Order', content: [bookingPage(), placesScript()] }),
    post: async (v, form, action) => bookingAction(v.me, form, action, await loadOrderData(v.me)),
  },
  brss_completecomplexorder: {
    get: async (v) => {
      const kind = RECEIVED[Number(v.url.searchParams.get('orderType'))] ?? RECEIVED[2];
      return { title: 'Complete Shipping/Storage Order', content: html`<div class="main about"><div class="wrapper"><h1>Create Shipping/<wbr />Storage Order</h1>${pageMessages([{ severity: 'confirm', text: `Your ${kind} order was received!` }])}</div></div>` };
    },
  },
  brss_createsupplyorder: small('supplies'),
  brss_createpackingorder: small('packing'),
  brss_usersettings: {
    get: async (v) => ({ title: 'User Settings', content: settingsPage(v.me) }),
    post: async (v, form, action) => {
      if (action === 'code' && tooManyEmails(v.request)) return errorAnswer(['Too many requests from your network. Please try again in an hour, or call us.']);
      return settingsAction(v.me, form, action, () => customerForToken(v.ctx, sessionToken(v.request)));
    },
  },
  brss_prearrival: { get: async () => ({ title: 'Services', content: [raw(contentFile('pre-arrival')), conversion('funnel')] }) },
};
MEMBERS.prearrival = MEMBERS.brss_prearrival;

async function memberPage(v: Visit, def: MemberPage): Promise<Response> {
  const back = `/BRSS_Login?startURL=${encodeURIComponent(`${v.path}${v.url.search}`)}`;
  if (v.form) {
    if (!def.post) return notFound(v);
    if (!v.me) return json({ redirect: back } satisfies Answer);
    const action = String(v.form.get('action') ?? '');
    if ((action === 'complete' || action === 'place') && tooManyOrders(v.request)) return json(errorAnswer(['Too many tries from your network. Please wait a few minutes and try again.']));
    return json(await def.post({ ...v, me: v.me }, v.form, action));
  }
  if (!v.me) return goTo(back);
  const { title, content } = await def.get({ ...v, me: v.me });
  return page(customerPage({ title, viewer: v.viewer, path: v.path, content }));
}

async function registration(v: Visit): Promise<Response> {
  if (!v.form) return page(customerPage({ title: 'Create your account', viewer: v.viewer, path: v.path, content: registrationPage() }));
  const action = String(v.form.get('action') ?? '');
  if (action === 'code' ? tooManyEmails(v.request) : tooManyLogins(v.request)) return json(errorAnswer(['Too many requests from your network. Please try again later, or call us.']));
  const { answer, signedIn }: { answer: Answer; signedIn?: SignedIn } = await registrationAction(v.ctx, v.form, action);
  return json(answer, 200, signedIn ? sessionCookie(signedIn.token) : undefined);
}

// ---- small addresses -------------------------------------------------------------------------------------------

/** The days that cannot be booked, for the date pickers. Reasons are the office's business. */
async function blockedDates(v: Visit): Promise<Response> {
  const rows = await withScope(v.ctx, P.ordersRead, loadUpcomingBlocked);
  return json(rows.map((b) => ({ start: b.startDate, end: b.endDate, allDay: b.allDay || b.windows.length === 0, windows: b.windows, buildings: b.buildings })));
}

const LISTED = ['/', '/BRSS_Home', '/BRSS_Services', '/BRSS_Pricing', '/BRSS_FAQ', '/BRSS_AboutUs', '/BRSS_Employments', '/BRSS_ContactUs', '/BRSS_Login', '/BRSS_SelfRegistration', '/BRSS_PrivacyPolicy', '/BRSS_TermsAndConditions'];
const sitemap = (): Response =>
  new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${LISTED.map((path) => `<url><loc>${siteOrigin()}${path}</loc></url>`).join('\n')}\n</urlset>\n`, { headers: headers('text/xml; charset=utf-8') });
const robots = (): Response => new Response(siteEnvironment() === 'live' ? `User-agent: *\nAllow: /\nDisallow: /ChangePassword\nSitemap: ${siteOrigin()}/sitemap\n` : 'User-agent: *\nDisallow: /\n', { headers: headers('text/plain; charset=utf-8') });

const MAINTENANCE = html`<section style="background: #FBF8F2">
<div style="max-width: 900px; margin: 0 auto; padding: 96px 32px 120px; display: flex; flex-direction: column; gap: 24px">
<span style="font-family: 'Big Shoulders Display', sans-serif; font-weight: 900; font-size: 28px; letter-spacing: 0.04em; color: #B31B1B">Maintenance</span>
<h1 style="margin: 0; font-family: 'Big Shoulders Display', sans-serif; font-weight: 900; font-size: clamp(56px, 8vw, 112px); line-height: 0.86; text-transform: uppercase">Back soon</h1>
<p style="margin: 0; max-width: 36rem; font-size: 18px; color: #3F3833">We are doing some scheduled work on the site. Please check back shortly. Your orders and appointments are not affected.</p>
<div style="display: flex; flex-wrap: wrap; gap: 14px; margin-top: 8px"><a class="s26-btn" href="/BRSS_Home">Go to the home page</a><a href="/BRSS_ContactUs" style="display: inline-flex; align-items: center; justify-content: center; min-height: 54px; padding: 0 30px; border: 2px solid #1A1614; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; text-decoration: none">Contact us</a></div>
<p style="margin: 0; font-size: 15px; color: #5C534D">Need help now? Call <a href="tel:+16075243130" style="font-weight: 700">(607) 524-3130</a> or email <a href="mailto:brss@studentagencies.com" style="font-weight: 700">brss@studentagencies.com</a>.</p>
</div>
</section>`;

const OTHER: Record<string, (v: Visit) => Promise<Response> | Response> = {
  brss_login: login,
  login,
  logout,
  'secur/logout.jsp': logout,
  brss_forgotpassword: forgot,
  changepassword: changePassword,
  brss_selfregistration: registration,
  brss_dates: blockedDates,
  brss_maintenance: (v) => open(v, 'Back soon', MAINTENANCE),
  sitemap,
  'sitemap.xml': sitemap,
  'robots.txt': robots,
  r: () => goTo(MAPS),
};

// ---- the door ------------------------------------------------------------------------------------------------------

async function route(v: Visit): Promise<Response> {
  const key = v.path.slice(1).toLowerCase();
  if (Object.hasOwn(OTHER, key)) return OTHER[key](v);
  if (Object.hasOwn(MEMBERS, key)) return memberPage(v, MEMBERS[key]);
  if (Object.hasOwn(STATIC, key)) return staticPage(v, STATIC[key]);
  return notFound(v);
}

const SORRY = 'Something went wrong on our side. Nothing more was done. Please try again, or call us at (607) 524-3130.';

export async function handleSite(request: Request, path: string[]): Promise<Response> {
  const fromScript = request.headers.get('x-site-form') === '1';
  const where = `/${path.join('/')}`;
  const visitor: Viewer = null;
  try {
    const post = request.method === 'POST';
    if (post && !fromOwnPage(request)) return new Response('This form has to be sent from our own website.', { status: 403, headers: headers('text/plain; charset=utf-8') });
    if (post && tooManyPosts(request)) return new Response('Too many requests. Please wait a few minutes.', { status: 429, headers: headers('text/plain; charset=utf-8') });
    const ctx = await siteContext();
    const form = post ? await readForm(request) : null;
    const me = await customerForToken(ctx, sessionToken(request));
    const viewer: Viewer = me ? { firstName: me.customer.firstName ?? '' } : null;
    return await route({ request, url: new URL(request.url), path: where, ctx, me, viewer, form });
  } catch (error) {
    if (error instanceof ValidationError) return fromScript ? json(errorAnswer(error.message.split('\n'))) : page(publicPage({ title: 'Please try again', viewer: visitor, path: where, content: problem(error.message) }), 400);
    if (error instanceof NotFoundError) return fromScript ? json(errorAnswer(['That could not be found. Please reload the page.'])) : notFound({ viewer: visitor });
    console.error('[brss-site]', error);
    await logServerError(error, { source: 'brss-site', path: where });
    return fromScript ? json(errorAnswer([SORRY])) : page(publicPage({ title: 'Something went wrong', viewer: visitor, path: where, content: problem(SORRY) }), 500);
  }
}

const problem = (text: string): Html => html`<section style="background: #FBF8F2"><div style="max-width: 900px; margin: 0 auto; padding: 96px 32px 120px"><div class="s26-form">${pageMessages([{ severity: 'error', text }])}</div><p><a href="/BRSS_Home" style="font-weight: 700">Go to the home page</a></p></div></section>`;

export const brssSite = { handle: handleSite };
