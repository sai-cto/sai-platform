/**
 * Fake data for test mode (the sandbox) and the local demo database: a handful of clients across
 * the three service lines, the estate we run for them with monitors in every state, Dashlane
 * references (pointers only: there is nothing secret to fake), a year of invoices and a day of
 * monitor runs. Dates are counted from today. Never real names, emails or phone numbers.
 *
 * The watched hosts are the reserved documentation domains (example.com, .org, .net), which really
 * answer: in the demo database's live mode the monitors check them and settle on real results,
 * instead of going down on hosts that do not exist. Everything else uses made-up hosts under them.
 *
 * Every table gets at least two rows that its archive guard allows (the automatic tests archive
 * one and compare it with another).
 */
import type { Scope } from '@/core/db/scope';
import { customerEntity } from '@/core/records/core-entities';
import { fakePerson, seedRecords, seededRandom } from '@/core/sandbox/seeding';
import { assetEntity, clientEntity, contactEntity, engagementEntity, incidentEntity, invoiceEntity, monitorEntity, noteEntity, sweepEntity, vaultRefEntity } from './entities';
import { addDays, localDay } from './rules';
import type { MonitorConfig, MonitorKind, MonitorState, SweepResult } from './types';

const TEAM = ['Example Engineer', 'Example Developer', 'Example Designer', 'Example Consultant'];

export async function seedDemoData(s: Scope): Promise<void> {
  const random = seededRandom(`${s.ctx.business.code}:${s.ctx.environment}`);
  const now = new Date();
  const today = localDay(now, s.ctx.business.timeZone);
  const month = (offset: number) => {
    const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + offset);
    return d.toISOString().slice(0, 10);
  };
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
  const [lead, dev, designer, consultant] = TEAM;

  await seedRecords(s, customerEntity, Array.from({ length: 3 }, (_, i) => ({ ...fakePerson(random, 201 + i), kind: 'person' as const })));

  // ---- clients ----------------------------------------------------------------------------------
  const [bakery, studentOrg, startup, sister, prospect, , gallery] = await seedRecords(s, clientEntity, [
    {
      name: 'Example Bakery', kind: 'business', status: 'active', owner: lead, backup: dev, website: 'https://example.com', startedOn: month(-14), lastContactOn: addDays(today, -9),
      readme: 'Site: static build, deployed from the main branch of the repo (see Estate).\nDNS is at the registrar, not the host: change records there.\nThe owner prefers a call to email. Menu changes come in on Mondays.\nLogins: Dashlane "Example Bakery" collection. Never paste a password here.',
    },
    {
      name: 'Example Student Association', kind: 'student_org', status: 'active', owner: designer, backup: null, website: 'https://example.org', startedOn: month(-20), lastContactOn: addDays(today, -74),
      readme: 'Officers change every spring: the new president gets the CMS login from Dashlane sharing, never by email.\nEvents page is edited by the officers themselves.',
    },
    { name: 'Example Robotics', kind: 'startup', status: 'active', owner: dev, backup: lead, website: 'https://example.net', startedOn: month(-8), lastContactOn: addDays(today, -3), readme: 'Two founders. Google Workspace on their account; we are delegated admins.\nSecurity checkup done; 2FA enforced for everyone.' },
    { name: 'Example Student Company', kind: 'internal', status: 'active', owner: lead, backup: consultant, website: null, startedOn: month(-5), lastContactOn: addDays(today, -20), readme: 'Licenses one of our Console modules. We host it; they own their data. Renewal is yearly.' },
    { name: 'Example Coffee Roasters', kind: 'business', status: 'prospect', owner: consultant, backup: null, website: null, startedOn: null, lastContactOn: addDays(today, -6), readme: null },
    { name: 'Example Theatre Club', kind: 'student_org', status: 'former', owner: null, backup: null, website: null, startedOn: month(-30), lastContactOn: addDays(today, -400), readme: 'Site handed back to the club in full; nothing of ours is left.' },
    { name: 'Example Gallery', kind: 'nonprofit', status: 'paused', owner: designer, backup: lead, website: null, startedOn: month(-11), lastContactOn: addDays(today, -40), readme: null },
  ]);

  const people = Array.from({ length: 8 }, (_, i) => fakePerson(random, 301 + i));
  const name = (i: number) => `${people[i].firstName} ${people[i].lastName}`;
  await seedRecords(s, contactEntity, [
    { clientId: bakery.id, name: name(0), role: 'Owner', email: people[0].email, phone: people[0].phone, isPrimary: true, isBilling: true },
    { clientId: studentOrg.id, name: name(1), role: 'President', email: people[1].email, phone: null, isPrimary: true, isBilling: false, endsOn: addDays(today, 10) },
    { clientId: studentOrg.id, name: name(2), role: 'Treasurer', email: people[2].email, phone: null, isPrimary: false, isBilling: true, endsOn: addDays(today, 10) },
    { clientId: startup.id, name: name(3), role: 'Co-founder', email: people[3].email, phone: people[3].phone, isPrimary: true, isBilling: true },
    { clientId: startup.id, name: name(4), role: 'Co-founder', email: people[4].email, phone: null, isPrimary: false, isBilling: false },
    { clientId: sister.id, name: name(5), role: 'General manager', email: people[5].email, phone: null, isPrimary: true, isBilling: true },
    { clientId: prospect.id, name: name(6), role: 'Owner', email: people[6].email, phone: people[6].phone, isPrimary: true, isBilling: false },
  ]);

  await seedRecords(s, noteEntity, [
    { clientId: bakery.id, kind: 'call', body: 'Wants online ordering for the holidays. Quoted a small add-on; they will decide next week.', authorName: lead, createdAt: hoursAgo(9 * 24) },
    { clientId: bakery.id, kind: 'note', body: 'Moved the image hosting to the CDN; pages load in half the time.', authorName: dev, createdAt: hoursAgo(30 * 24) },
    { clientId: studentOrg.id, kind: 'email', body: 'Asked who the incoming officers are. No answer yet.', authorName: designer, createdAt: hoursAgo(74 * 24) },
    { clientId: startup.id, kind: 'meeting', body: 'Security checkup review: two shared accounts left to split; DMARC to move from none to quarantine.', authorName: dev, createdAt: hoursAgo(3 * 24) },
    { clientId: prospect.id, kind: 'meeting', body: 'Walked through a site build plus care plan. Sending a proposal.', authorName: consultant, createdAt: hoursAgo(6 * 24) },
  ]);

  // ---- engagements ------------------------------------------------------------------------------
  const engagements = await seedRecords(s, engagementEntity, [
    { clientId: bakery.id, kind: 'build', name: 'Website build', status: 'ended', startedOn: month(-14), endsOn: month(-12), oneTimeCents: 350000 },
    { clientId: bakery.id, kind: 'care_plan', name: 'Care plan', status: 'active', startedOn: month(-12), recurringCents: 7500, interval: 'month', includedHours: 1 },
    { clientId: studentOrg.id, kind: 'care_plan', name: 'Care plan (yearly)', status: 'active', startedOn: month(-20), renewsOn: addDays(today, 24), recurringCents: 60000, interval: 'year' },
    { clientId: startup.id, kind: 'package', name: 'Security checkup', status: 'ended', startedOn: month(-2), endsOn: month(-1), oneTimeCents: 120000 },
    { clientId: startup.id, kind: 'retainer', name: 'IT retainer', status: 'active', startedOn: month(-1), recurringCents: 40000, interval: 'month', includedHours: 5, hourlyRateCents: 6000 },
    { clientId: startup.id, kind: 'hourly', name: 'Automation work', status: 'active', startedOn: month(-1), hourlyRateCents: 6000 },
    { clientId: sister.id, kind: 'license', name: 'Console module licence', status: 'active', startedOn: month(-5), renewsOn: addDays(today, 200), recurringCents: 25000, interval: 'month' },
    { clientId: prospect.id, kind: 'build', name: 'Website build (proposed)', status: 'proposed', oneTimeCents: 280000 },
    { clientId: prospect.id, kind: 'care_plan', name: 'Care plan (proposed)', status: 'proposed', recurringCents: 7500, interval: 'month' },
    { clientId: gallery.id, kind: 'care_plan', name: 'Care plan', status: 'paused', startedOn: month(-11), recurringCents: 5000, interval: 'month' },
  ]);
  const plan = (clientId: string, kind: string) => engagements.find((e) => e.clientId === clientId && e.kind === kind && e.status === 'active');

  // ---- Dashlane references (pointers only) ------------------------------------------------------
  const [bakeryHost, bakeryRegistrar, orgCms, robotsWorkspace, sisterHost, labsGitHub, labsAws] = await seedRecords(s, vaultRefEntity, [
    { clientId: bakery.id, label: 'Hosting account', dashlaneItem: 'Bakery · Hosting', dashlaneCollection: 'Clients · Example Bakery', heldBy: 'sai', sharedWith: 'Tech team', owner: lead, rotateEveryDays: 180, lastRotatedOn: addDays(today, -170) },
    { clientId: bakery.id, label: 'Domain registrar', dashlaneItem: 'Bakery · Registrar', dashlaneCollection: 'Clients · Example Bakery', heldBy: 'both', sharedWith: 'Tech team, the owner', owner: lead, rotateEveryDays: 365, lastRotatedOn: addDays(today, -200) },
    { clientId: studentOrg.id, label: 'CMS admin', dashlaneItem: 'Student Association · CMS', dashlaneCollection: 'Clients · Student orgs', heldBy: 'both', sharedWith: 'Tech team, the president', owner: designer, rotateEveryDays: 120, lastRotatedOn: addDays(today, -140) },
    { clientId: startup.id, label: 'Workspace delegated admin', dashlaneItem: 'Robotics · Workspace admin', dashlaneCollection: 'Clients · Example Robotics', heldBy: 'sai', sharedWith: 'Tech team', owner: dev, rotateEveryDays: 90, lastRotatedOn: addDays(today, -20) },
    { clientId: sister.id, label: 'Hosting project', dashlaneItem: 'Student Company · Hosting', dashlaneCollection: 'Clients · SAI', heldBy: 'sai', sharedWith: 'CTO', owner: lead, rotateEveryDays: null, lastRotatedOn: null },
    { clientId: null, label: 'Code hosting organisation (owner)', dashlaneItem: 'Labs · Code hosting owner', dashlaneCollection: 'SAI Labs', heldBy: 'sai', sharedWith: 'CTO, tech lead', owner: lead, rotateEveryDays: 180, lastRotatedOn: addDays(today, -60) },
    { clientId: null, label: 'Cloud account (root)', dashlaneItem: 'Labs · Cloud root', dashlaneCollection: 'SAI Labs', heldBy: 'sai', sharedWith: 'CTO only', owner: lead, rotateEveryDays: 90, lastRotatedOn: addDays(today, -95) },
    { clientId: gallery.id, label: 'Old CMS login', dashlaneItem: 'Gallery · CMS', dashlaneCollection: 'Clients · Example Gallery', heldBy: 'both', sharedWith: 'Tech team', owner: designer, rotateEveryDays: null, lastRotatedOn: null },
    { clientId: null, label: 'Shared team mailbox', dashlaneItem: 'Labs · Team mailbox', dashlaneCollection: 'SAI Labs', heldBy: 'sai', sharedWith: 'Tech team', owner: consultant, rotateEveryDays: 365, lastRotatedOn: addDays(today, -30) },
  ]);

  // ---- estate -----------------------------------------------------------------------------------
  const assets = await seedRecords(s, assetEntity, [
    { clientId: bakery.id, kind: 'site', name: 'example.com', hostname: 'example.com', provider: 'Static host', accountOwner: 'sai', url: 'https://example.com', vaultRefId: bakeryHost.id, costCents: 2000, costInterval: 'month', owner: dev, notes: 'Builds on every push to main.' },
    { clientId: bakery.id, kind: 'domain', name: 'example.com', hostname: 'example.com', provider: 'Registrar', accountOwner: 'client', vaultRefId: bakeryRegistrar.id, renewsOn: addDays(today, 40), costCents: 1500, costInterval: 'year', owner: lead },
    { clientId: bakery.id, kind: 'repo', name: 'labs/bakery-site', provider: 'Code hosting', accountOwner: 'sai', vaultRefId: labsGitHub.id, owner: dev },
    { clientId: studentOrg.id, kind: 'site', name: 'example.org', hostname: 'example.org', provider: 'Managed CMS', accountOwner: 'client', url: 'https://example.org', vaultRefId: orgCms.id, renewsOn: addDays(today, 24), costCents: 0, owner: designer },
    { clientId: studentOrg.id, kind: 'domain', name: 'example.org', hostname: 'example.org', provider: 'Registrar', accountOwner: 'client', renewsOn: addDays(today, 150), costCents: 0, owner: designer },
    { clientId: startup.id, kind: 'domain', name: 'example.net', hostname: 'example.net', provider: 'Registrar', accountOwner: 'client', renewsOn: addDays(today, 300), owner: dev },
    { clientId: startup.id, kind: 'email', name: 'Mail for example.net', hostname: 'example.net', provider: 'Workspace', accountOwner: 'client', vaultRefId: robotsWorkspace.id, owner: dev, notes: 'SPF and DKIM published; DMARC at none, moving to quarantine.' },
    { clientId: startup.id, kind: 'site', name: 'www.example.net', hostname: 'www.example.net', provider: 'Static host', accountOwner: 'sai', url: 'https://www.example.net', vaultRefId: labsGitHub.id, costCents: 0, owner: dev },
    { clientId: sister.id, kind: 'app', name: 'console.example.com', hostname: 'console.example.com', provider: 'Cloud', accountOwner: 'sai', vaultRefId: sisterHost.id, costCents: 4500, costInterval: 'month', owner: lead, notes: 'Our hosting; their data. Backups nightly.' },
    { clientId: sister.id, kind: 'hosting', name: 'Database for console.example.com', provider: 'Cloud', accountOwner: 'sai', vaultRefId: labsAws.id, costCents: 2500, costInterval: 'month', owner: lead },
    { clientId: gallery.id, kind: 'account', name: 'Gallery analytics', provider: 'Analytics', accountOwner: 'sai', costCents: 0, owner: designer, notes: 'No Dashlane reference yet: find out who holds it.' },
  ]);
  const asset = (n: number) => assets[n];

  // ---- monitors ---------------------------------------------------------------------------------
  type SeedMonitor = { a: number; kind: MonitorKind; target: string; config?: MonitorConfig; state: MonitorState; detail: string | null; failures?: number; enabled?: boolean; expiresIn?: number; changedHoursAgo: number };
  // prettier-ignore
  const MONITORS: SeedMonitor[] = [
    { a: 0, kind: 'http', target: 'example.com', config: { path: '/', contains: 'Example Domain' }, state: 'up', detail: 'Answered 200', changedHoursAgo: 26 },
    { a: 0, kind: 'tls', target: 'example.com', state: 'warn', detail: 'Certificate expires in 12 days', expiresIn: 12, changedHoursAgo: 40 },
    { a: 1, kind: 'domain_expiry', target: 'example.com', state: 'warn', detail: 'Registration expires in 40 days', expiresIn: 40, changedHoursAgo: 120 },
    { a: 1, kind: 'email_auth', target: 'example.com', config: { dkimSelectors: [] }, state: 'up', detail: 'SPF and DMARC published', changedHoursAgo: 300 },
    { a: 3, kind: 'http', target: 'example.org', config: { path: '/', contains: 'Example Domain' }, state: 'down', detail: 'Answered 503', failures: 5, changedHoursAgo: 1 },
    { a: 3, kind: 'tls', target: 'example.org', state: 'up', detail: 'Valid certificate', expiresIn: 70, changedHoursAgo: 500 },
    { a: 5, kind: 'domain_expiry', target: 'example.net', state: 'up', detail: 'Registered', expiresIn: 300, changedHoursAgo: 700 },
    { a: 6, kind: 'email_auth', target: 'example.net', config: { dkimSelectors: ['google'] }, state: 'warn', detail: 'DMARC policy is none', changedHoursAgo: 72 },
    { a: 6, kind: 'dns', target: 'example.net', config: { recordType: 'NS', values: [] }, state: 'up', detail: 'Records match', changedHoursAgo: 400 },
    { a: 7, kind: 'http', target: 'www.example.net', config: { path: '/' }, state: 'unknown', detail: null, changedHoursAgo: 0 },
    { a: 8, kind: 'http', target: 'example.com', config: { path: '/' }, state: 'up', detail: 'Answered 200', enabled: false, changedHoursAgo: 900 },
  ];
  const monitors = await seedRecords(s, monitorEntity, MONITORS.map((m) => ({
    assetId: asset(m.a).id,
    clientId: asset(m.a).clientId,
    kind: m.kind,
    target: m.target,
    config: m.config ?? {},
    enabled: m.enabled ?? true,
    state: m.state,
    detail: m.detail,
    failures: m.failures ?? 0,
    expiresOn: m.expiresIn != null ? addDays(today, m.expiresIn) : null,
    lastChangeAt: m.state === 'unknown' ? null : hoursAgo(m.changedHoursAgo),
    checkedOn: m.state === 'unknown' ? null : today,
  })));

  // Incidents: one still open, a few closed in the last month (for uptime figures).
  const down = monitors[4];
  await seedRecords(s, incidentEntity, [
    { monitorId: down.id, clientId: down.clientId, startedAt: hoursAgo(1), endedAt: null, detail: 'Answered 503' },
    { monitorId: down.id, clientId: down.clientId, startedAt: hoursAgo(9 * 24), endedAt: hoursAgo(9 * 24 - 2), detail: 'Timed out after 8 s' },
    { monitorId: monitors[0].id, clientId: monitors[0].clientId, startedAt: hoursAgo(20 * 24), endedAt: hoursAgo(20 * 24 - 0.5), detail: 'Answered 502' },
  ]);

  // A day of runs (one stored per hour when nothing changed), for the response-time lines.
  const watched = monitors.filter((m) => m.enabled);
  await seedRecords(s, sweepEntity, Array.from({ length: 24 }, (_, i) => {
    const results: SweepResult[] = watched.map((m) => ({ id: m.id, state: m.state === 'unknown' ? 'unknown' : m.state, ms: m.kind === 'http' && m.state !== 'unknown' ? Math.round(180 + random() * 260 + (m.state === 'down' && i > 22 ? 7800 : 0)) : null }));
    return { ranAt: hoursAgo(24 - i), checked: watched.length, up: results.filter((r) => r.state === 'up').length, warn: results.filter((r) => r.state === 'warn').length, down: results.filter((r) => r.state === 'down').length, changed: i === 23 ? 1 : 0, durationMs: Math.round(1200 + random() * 900), results };
  }));

  // ---- invoices ---------------------------------------------------------------------------------
  const care = plan(bakery.id, 'care_plan');
  const retainer = plan(startup.id, 'retainer');
  const licence = plan(sister.id, 'license');
  type SeedInvoice = { clientId: string; engagementId?: string; period?: string; description: string; amountCents: number; status: 'draft' | 'sent' | 'paid' | 'void'; issuedOn?: string; dueOn?: string; paidOn?: string; paidCents?: number };
  const rows: SeedInvoice[] = [];
  // The bakery's care plan, paid every month for a year (this month not invoiced yet).
  for (let m = -11; m <= -1; m++) {
    const first = month(m);
    if (care) rows.push({ clientId: bakery.id, engagementId: care.id, period: first.slice(0, 7), description: `Care plan, ${first.slice(0, 7)}`, amountCents: 7500, status: 'paid', issuedOn: first, dueOn: addDays(first, 15), paidOn: addDays(first, 6 + (m % 3)), paidCents: 7500 });
  }
  for (let m = -4; m <= -1; m++) {
    const first = month(m);
    if (licence) rows.push({ clientId: sister.id, engagementId: licence.id, period: first.slice(0, 7), description: `Console module licence, ${first.slice(0, 7)}`, amountCents: 25000, status: 'paid', issuedOn: first, dueOn: addDays(first, 15), paidOn: addDays(first, 10), paidCents: 25000 });
  }
  rows.push(
    { clientId: bakery.id, description: 'Website build', amountCents: 350000, status: 'paid', issuedOn: month(-12), dueOn: addDays(month(-12), 15), paidOn: addDays(month(-12), 12), paidCents: 350000 },
    { clientId: startup.id, description: 'Security checkup', amountCents: 120000, status: 'paid', issuedOn: addDays(today, -26), dueOn: addDays(today, -11), paidOn: addDays(today, -12), paidCents: 120000 },
    { clientId: studentOrg.id, description: 'Care plan, yearly (last year)', amountCents: 60000, status: 'paid', issuedOn: addDays(today, -341), dueOn: addDays(today, -326), paidOn: addDays(today, -330), paidCents: 60000 },
    // Open: one overdue and part paid, one sent and not yet due, one draft, one voided.
    ...(retainer ? [{ clientId: startup.id, engagementId: retainer.id, period: month(-1).slice(0, 7), description: `IT retainer, ${month(-1).slice(0, 7)}`, amountCents: 40000, status: 'sent' as const, issuedOn: addDays(today, -30), dueOn: addDays(today, -15), paidCents: 10000 }] : []),
    ...(licence ? [{ clientId: sister.id, engagementId: licence.id, period: today.slice(0, 7), description: `Console module licence, ${today.slice(0, 7)}`, amountCents: 25000, status: 'sent' as const, issuedOn: addDays(today, -2), dueOn: addDays(today, 13) }] : []),
    { clientId: startup.id, description: 'Automation work, 6 hours', amountCents: 36000, status: 'draft' },
    { clientId: bakery.id, description: 'Holiday menu update (sent twice by mistake)', amountCents: 6000, status: 'void', issuedOn: addDays(today, -50) },
  );
  rows.sort((a, b) => (a.issuedOn ?? '9999').localeCompare(b.issuedOn ?? '9999'));
  await seedRecords(s, invoiceEntity, rows.map((r, i) => ({ ...r, number: `INV-${String(i + 1).padStart(6, '0')}`, engagementId: r.engagementId ?? null, period: r.period ?? null, paidCents: r.paidCents ?? 0 })));
}
