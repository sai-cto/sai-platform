/**
 * The two page templates of bigredboxes.com: `publicPage` (BRSS_SiteTemplate) and `customerPage`
 * (BRSS_PageTemplate: the same header and footer around the older forms, with jQuery and the
 * original widgets). Whole HTML documents: nothing of the console is on them.
 */
import { BUSINESS, analyticsOn, siteEnvironment } from './config';
import { html, raw, type Html, type Value } from './html';

const ASSETS = '/brss/site';
const FONTS = raw(`<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Big+Shoulders+Display:wght@700;800;900" />
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Public+Sans:wght@400;500;600;700;800" />`);

/** Google Analytics, Ads and Tag Manager, with the ids of bigredboxes.com. Off unless the site is live (config.ts). */
const ANALYTICS = raw(`<script async src="https://www.googletagmanager.com/gtag/js?id=UA-122528208-6"></script>
<script>
window.dataLayer = window.dataLayer || [];
function gtag() { dataLayer.push(arguments); }
gtag('js', new Date());
gtag('config', 'UA-122528208-6');
gtag('config', 'AW-769036380');
</script>
<script>(function (w, d, s, l, i) {
w[l] = w[l] || []; w[l].push({ 'gtm.start': new Date().getTime(), event: 'gtm.js' });
var f = d.getElementsByTagName(s)[0], j = d.createElement(s); j.async = true;
j.src = 'https://www.googletagmanager.com/gtm.js?id=' + i; f.parentNode.insertBefore(j, f);
})(window, document, 'script', 'dataLayer', 'GTM-K3BBNZGR');</script>`);
const ANALYTICS_NOSCRIPT = raw('<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-K3BBNZGR" height="0" width="0" style="display:none;visibility:hidden"></iframe></noscript>');

/** The Google Ads "conversion" the old pages reported. */
export function conversion(kind: 'funnel' | 'order'): Html | null {
  if (!analyticsOn()) return null;
  return kind === 'order'
    ? raw(`<script>gtag('event', 'conversion', { 'send_to': 'AW-769036380/vSmDCM7I56EBENyg2u4C', 'transaction_id': '' });</script>`)
    : raw(`<script>gtag('event', 'conversion', {'send_to': 'AW-769036380/n67_CMTB56EBENyg2u4C'});</script>`);
}

/** Who is looking: the first name of the logged-in customer, or null for a visitor. */
export type Viewer = { firstName: string } | null;
export type PageInput = { title: string; viewer: Viewer; content: Value; /** The page's own address, e.g. "/BRSS_FAQ". */ path: string };

function header(viewer: Viewer, path: string): Html {
  const link = (href: string, text: string) => html`<a href="${href}" aria-current="${path.toLowerCase() === href.toLowerCase() ? 'page' : 'false'}">${text}</a>\n`;
  return html`<header class="s26-header">
<div class="s26-header-row">
<a class="s26-brand" href="/BRSS_Home">
<img src="${ASSETS}/logo.png" alt="Big Red Shipping &amp; Storage, EST 1986" width="60" height="62" />
<span>Big Red<br />Shipping &amp; Storage</span>
</a>
<button class="s26-menu" type="button" aria-expanded="false" aria-controls="s26-navbox">Menu</button>
<div class="s26-navbox" id="s26-navbox">
<nav class="s26-nav" aria-label="Main">
${link('/BRSS_Pricing', 'Pricing')}${link('/BRSS_Services', 'Services')}${link('/BRSS_FAQ', 'FAQ')}${link('/BRSS_AboutUs', 'About')}${link('/BRSS_Employments', 'Jobs')}${link('/BRSS_ContactUs', 'Contact')}</nav>
<div class="s26-actions">
${
  viewer
    ? html`<span class="s26-user">Hi, ${viewer.firstName}</span><a href="/BRSS_OrdersDashboard">My orders</a><a href="/logout">Log out</a><a class="s26-cta" href="/BRSS_CreateComplexOrder">New order</a>`
    : html`<a href="/BRSS_Login">Log in</a><a href="/BRSS_SelfRegistration">New user?</a><a class="s26-cta" href="/BRSS_Home#finder">Get started</a>`
}
</div>
</div>
</div>
</header>`;
}

function footer(viewer: Viewer): Html {
  return html`<footer class="s26-footer">
<div class="s26-footer-in">
<div class="s26-footer-top">
<div class="s26-footer-brand">
<img src="${ASSETS}/logo-light.png" alt="Big Red Shipping &amp; Storage, EST 1986" width="72" height="75" />
<address><span style="font-weight: 800">Big Red Shipping &amp; Storage</span><span>409 College Ave, Ithaca, NY 14850</span><a href="${BUSINESS.phoneHref}">${BUSINESS.phone}</a><a href="mailto:${BUSINESS.email}">${BUSINESS.email}</a></address>
</div>
<nav aria-label="Footer">
<div><span>Book</span><a href="/BRSS_Home#finder">Get started</a><a href="/BRSS_Pricing">Pricing</a><a href="/BRSS_Services">Services</a><a href="https://www.bigredprearrival.com">Pre-Arrival</a>${viewer ? html`<a href="/BRSS_OrdersDashboard">My orders</a>` : html`<a href="/BRSS_Login">Log in</a>`}</div>
<div><span>Help</span><a href="/BRSS_FAQ">FAQ</a><a href="/BRSS_ContactUs">Contact us</a><a href="/BRSS_TermsAndConditions">Terms and conditions</a><a href="/BRSS_PrivacyPolicy">Privacy policy</a></div>
<div><span>BRSS</span><a href="/BRSS_AboutUs">About us</a><a href="/BRSS_Employments">Jobs</a><a href="https://www.instagram.com/bigredshippingandstorage/">Instagram</a></div>
</nav>
</div>
<div class="s26-legal">&copy; 2026 Big Red Shipping &amp; Storage &middot; EST 1986 &middot; A Division of Student Agencies, Inc. &middot; <a href="/BRSS_PrivacyPolicy">Privacy policy</a> &middot; <a href="/BRSS_TermsAndConditions">Terms</a></div>
</div>
</footer>`;
}

/** Pages of a site that is not the real one yet stay out of search engines. */
const robots = () => (siteEnvironment() === 'live' ? null : raw('<meta name="robots" content="noindex, nofollow" />'));

const DESCRIPTION = 'Summer storage, shipping, Pre-Arrival and moving supplies for Cornell students, from Big Red Shipping & Storage. Student-run since 1986, a division of Student Agencies, Inc.';
const PRE_ARRIVAL_STRIP = raw('<a class="s26-pre" href="https://www.bigredprearrival.com">Incoming freshman? Have your boxes waiting in your room on move-in day. <span>Book Pre-Arrival</span></a>');

/** Home, Services, Pricing … and the log-in pages. */
export function publicPage(page: PageInput & { head?: Html | null; strip?: boolean; scripts?: boolean; /** Never tells Google about this page (its address holds a secret). */ untracked?: boolean }): string {
  const tracked = analyticsOn() && !page.untracked;
  return html`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${page.title} | Big Red Shipping &amp; Storage</title>
<meta name="description" content="${DESCRIPTION}" />
${robots()}
<link rel="icon" type="image/png" href="${ASSETS}/favicon.png" />
${tracked ? ANALYTICS : null}
${FONTS}
<link rel="stylesheet" href="${ASSETS}/site.css" />
${page.head}
</head>
<body class="s26">
${tracked ? ANALYTICS_NOSCRIPT : null}
<a class="s26-skip" href="#main">Skip to content</a>
${page.strip ? PRE_ARRIVAL_STRIP : null}
${header(page.viewer, page.path)}
<main id="main">
${page.content}
</main>
${footer(page.viewer)}
<script src="${ASSETS}/menu.js"></script>
${page.scripts ? raw(`<script src="${ASSETS}/forms.js"></script>`) : null}
</body>
</html>`.text;
}

const APP = `${ASSETS}/app`;
const APP_DESCRIPTION = 'As Preferred Vendor of Cornell Student and Campus Life Big Red Shipping and Storage has been servicing Cornell students and the greater Ithaca area for over 30 years. We handle all your shipping and storage needs, as well packing and supply orders.';

/** Sign-up, order forms, My Orders, order details, settings. */
export function customerPage(page: PageInput): string {
  return html`<!DOCTYPE html>
<html lang="en">
<head>
<title>${page.title} — Big Red Shipping &amp; Storage</title>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="description" content="${APP_DESCRIPTION}" />
${robots()}
<link rel="icon" type="image/png" href="${ASSETS}/favicon.png" />
<link rel="stylesheet" href="https://maxcdn.bootstrapcdn.com/font-awesome/4.4.0/css/font-awesome.min.css" integrity="sha384-MI32KR77SgI9QAPUs+6R7leEOwtop70UsjEtFEezfKnMjXWx15NENsZpfDgq8m8S" crossorigin="anonymous" />
<link rel="stylesheet" type="text/css" href="${APP}/css/framework.css" />
<link rel="stylesheet" type="text/css" href="${APP}/css/jquery-ui-core.css" />
<link rel="stylesheet" type="text/css" href="${APP}/css/widgets.css" />
<link rel="stylesheet" type="text/css" href="${APP}/css/custom.css" />
${FONTS}
<link rel="stylesheet" href="${ASSETS}/site.css" />
<link rel="stylesheet" href="${ASSETS}/app.css" />
<script src="${APP}/js/jquery-1.11.1.min.js"></script>
<script src="${APP}/js/functions.js"></script>
<script src="${APP}/js/jquery-ui-1.11.4.min.js"></script>
<script src="${APP}/js/jquery.waypoints-3.0.0.min.js"></script>
<script src="${APP}/js/jquery.scrollTo-2.1.2.min.js"></script>
<script src="${APP}/js/jquery.widgets.js"></script>
${analyticsOn() ? ANALYTICS : null}
</head>
<body class="s26 s26app">
${analyticsOn() ? ANALYTICS_NOSCRIPT : null}
${header(page.viewer, page.path)}
${page.content}
${footer(page.viewer)}
<script src="${ASSETS}/menu.js"></script>
<script src="${ASSETS}/customer.js"></script>
</body>
</html>`.text;
}
