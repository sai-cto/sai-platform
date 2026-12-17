/** "How to test": what each tab is for, what to try in test mode, and how to send feedback. */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { Card, PageHeader } from '@/ui/layout';

export function HowToTestPage({ ctx, basePath }: PortalPageProps) {
  const tabs: [string, string][] = [
    ['Today', 'what needs somebody now. Start here.'],
    ['Dedications', 'every dedication bought, and how far along it is.'],
    ['Ads', 'the same for Freshman Register ads.'],
    ['Production', 'the yearbook’s sections and pages: who has them and when they are due.'],
    ['Calendar', 'every date in one month.'],
    ['Sales', 'what sold in Shopify (managers). To change an order or a product, use Shopify.'],
  ];
  const steps: { title: string; detail: string; href: string }[] = [
    { title: 'Take a new order', detail: 'Today › New dedication orders › Assign to me. It leaves the list, and the dedication shows your name.', href: basePath },
    { title: 'Read what a buyer sent', detail: 'Dedications › Form submitted, open one. The text and the links to the photos are under What the buyer sent.', href: `${basePath}/dedications?show=form_submitted` },
    { title: 'Move a dedication along', detail: 'Press the Next button: Start design, Proof sent, Buyer approved. To finish, type the page it is on and press Save.', href: `${basePath}/dedications` },
    { title: 'Find the ones missing the form', detail: 'Dedications › Missing form. I contacted them only remembers that you did; nothing is sent.', href: `${basePath}/dedications?show=missing` },
    { title: 'Match a form answer', detail: 'When a buyer typed the wrong order number, Today says so. Choose the right order once.', href: `${basePath}/dedications/unmatched` },
    { title: 'Work an ad', detail: 'Ads: press Files received, then paste a link to the artwork.', href: `${basePath}/ads` },
    { title: 'Plan some pages', detail: 'Production: Add pages to a section, open one, say who has it, what it needs and when it is due. Try By status.', href: `${basePath}/production` },
    { title: 'Add a deadline', detail: 'Calendar › Add deadline. It shows on Today in its last week, and turns red when it is late.', href: `${basePath}/calendar` },
    { title: 'Bring in the sheet', detail: 'Managers: Dedications › Update data. Bring the same file in twice; the second time says it is already up to date.', href: `${basePath}/dedications/update-data` },
    { title: 'Search', detail: 'Search (top of every page, or Ctrl/⌘ K) by order number, name, email or page.', href: basePath },
  ];
  return (
    <div className="space-y-5">
      <PageHeader title="How to test" description="Try everything in test mode, and tell us what is confusing, wrong or missing." />
      <Card title="What each tab is for">
        <dl className="space-y-1.5 text-sm text-zinc-700">{tabs.map(([name, what]) => <div key={name}><dt className="inline font-semibold text-zinc-900">{name}: </dt><dd className="inline">{what}</dd></div>)}</dl>
      </Card>
      <Card title="1. Switch to test mode first">
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-zinc-700">
          <li>Use the <strong>Live / Test mode</strong> switch at the top right. In test mode a striped yellow banner stays on screen.</li>
          <li>Test mode is filled with made-up buyers, ads and pages. Change anything you like.</li>
          <li><strong>Live</strong> is the Cornellian’s real data. Look around, but please practise in test mode.</li>
          <li>This app never emails buyers and never changes anything in Shopify, the sheet or the form.</li>
        </ul>
        {ctx.environment === 'live' && ctx.permissions.has('business.sandbox.use') ? (
          <Link href={`/console/${ctx.business.slug}/sandbox/app/how-to-test`} className="mt-3 inline-flex min-h-11 items-center rounded-md bg-amber-300 px-4 text-sm font-medium text-amber-950 hover:bg-amber-400">Open test mode</Link>
        ) : null}
      </Card>
      <Card title="2. What to try" flush>
        <ol className="divide-y divide-zinc-100">
          {steps.map((s, i) => (
            <li key={s.title}>
              <Link href={s.href} className="flex min-h-11 gap-3 px-4 py-3 hover:bg-zinc-50">
                <span className="w-6 shrink-0 text-sm font-semibold text-zinc-600 tabular-nums">{i + 1}</span>
                <span className="min-w-0"><span className="block text-sm font-medium text-zinc-900">{s.title}</span><span className="block text-sm text-zinc-600">{s.detail}</span></span>
              </Link>
            </li>
          ))}
        </ol>
      </Card>
      <Card title="3. Tell us what you think">
        <p className="text-sm text-zinc-700">Press <strong>Send feedback</strong> (at the bottom of every page). Say what you were doing and what you expected; the page you are on is sent with it. Small things count: a word that is wrong, a number that looks off, a button that is hard to find.</p>
      </Card>
    </div>
  );
}
