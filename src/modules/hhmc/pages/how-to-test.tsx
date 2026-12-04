/**
 * "How to test": the page HHMC's managers read before trying the app. What to try, how to stay
 * in test mode, and how to send feedback. Plain words, no setup needed.
 */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { Card, PageHeader } from '@/ui/layout';

export function HowToTestPage({ ctx, basePath }: PortalPageProps) {
  const sandbox = `/console/${ctx.business.slug}/sandbox/app`;
  const steps: { title: string; detail: string; href: string }[] = [
    { title: 'Add a lead', detail: 'Leads › Add lead. Use any made-up name and an email or phone.', href: `${basePath}/leads/new` },
    { title: 'Turn it into a work request', detail: 'On the lead, press Convert to work request. It keeps the contact if one already exists.', href: `${basePath}/leads` },
    { title: 'Build and send the estimate', detail: 'On the work request, add line items (or use the estimate builder), then Send estimate.', href: `${basePath}/jobs` },
    { title: 'Sign it as the customer and pay the deposit', detail: 'Copy link on the estimate, open it in a private window, sign, then pay the 20% deposit with the test card 4242 4242 4242 4242 (any future date, any 3 digits, any ZIP). You see the exact total before paying (there is no card fee).', href: `${basePath}/estimates` },
    { title: 'Confirm the move', detail: 'Paying the deposit does not confirm the move: the work request says Paid, needs scheduling. Check the date, press Confirm move, and it goes on the Calendar. Try Reschedule.', href: `${basePath}/schedule` },
    { title: 'Or record a deposit by hand', detail: 'On a signed estimate, Record deposit: cash, check, card (Shopify) or other. Then press Confirm move.', href: `${basePath}/jobs` },
    { title: 'Invoice and charge the balance', detail: 'After the move: actual hours, Create invoice, Send invoice, then (managers) Charge remaining balance: the saved card pays the rest and the invoice shows Paid.', href: `${basePath}/invoices` },
    { title: 'Try a card that is declined', detail: 'Pay a deposit with 4000 0000 0000 0002: you get a clear message and can try another card; the move stays unconfirmed. Card 4000 0027 6000 3184 asks for the bank\'s approval, and later fails "Charge remaining balance", so you can try Send payment link.', href: `${basePath}/jobs` },
    { title: 'Refund a payment', detail: 'Managers: under Payments on the work request, Refund all or part of a payment, with a reason. A debit test card (no card fee) is 4000 0566 5566 5556.', href: `${basePath}/jobs` },
    { title: 'Look at saved cards', detail: 'Managers: Data › Payment methods. Press Show payment details; each look is recorded in the Activity log. Card numbers are never stored.', href: `${basePath}/payment-methods` },
    { title: 'Cancel a move', detail: 'Cancel job on a confirmed move: give a reason and say what happens to the deposit.', href: `${basePath}/jobs` },
    { title: 'Search and print', detail: 'Search (top of every page, or Ctrl/⌘ K) by name, phone, email or number. Print / PDF on an estimate or invoice.', href: basePath },
    { title: 'Check the numbers', detail: 'The Dashboard: every number opens the list behind it. Compare a few with what you know.', href: basePath },
  ];
  return (
    <div className="space-y-5">
      <PageHeader title="How to test" description="Try everything you do in Movegistics today, in test mode, and tell us what is confusing, wrong or missing." />

      <Card title="1. Switch to test mode first">
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-zinc-700">
          <li>
            Use the <strong>Live / Test mode</strong> switch at the top right. In test mode a striped yellow banner stays on screen, and the address
            has <span className="font-mono text-xs">/sandbox/</span> in it.
          </li>
          <li>Test mode is filled with made-up customers and moves at every stage. Nothing there touches real customers and no real card is charged: card payments run in the Authorize.net sandbox with test cards.</li>
          <li>
            <strong>Live</strong> is HHMC&apos;s real data from Movegistics. Look around, but please practise in test mode.
          </li>
        </ul>
        {ctx.environment === 'live' && ctx.permissions.has('business.sandbox.use') ? (
          <Link href={`${sandbox}/how-to-test`} className="mt-3 inline-flex min-h-11 items-center rounded-md bg-amber-300 px-4 text-sm font-medium text-amber-950 hover:bg-amber-400">
            Open test mode
          </Link>
        ) : null}
      </Card>

      <Card title="2. What to try" flush>
        <ol className="divide-y divide-zinc-100">
          {steps.map((s, i) => (
            <li key={s.title}>
              <Link href={s.href} className="flex min-h-11 gap-3 px-4 py-3 hover:bg-zinc-50">
                <span className="w-6 shrink-0 text-sm font-semibold text-zinc-500 tabular-nums">{i + 1}</span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-zinc-900">{s.title}</span>
                  <span className="block text-sm text-zinc-600">{s.detail}</span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </Card>

      <Card title="3. Tell us what you think">
        <p className="text-sm text-zinc-700">
          Press <strong>Send feedback</strong> (bottom right of every page). Say what you were doing and what you expected; the page you are on is sent with it.
          Small things count: a word that is wrong, a number that looks off, a button that is hard to find. Fonts, colours and layout are open to change too.
        </p>
      </Card>
    </div>
  );
}
