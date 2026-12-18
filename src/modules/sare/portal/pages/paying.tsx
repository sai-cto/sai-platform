/** Paying: the pay form, one payment with its receipt, autopay, and saved accounts. */
import { randomUUID } from 'node:crypto';
import { CreditCard, Landmark } from 'lucide-react';
import { notFound, redirect } from 'next/navigation';
import { NotFoundError } from '@/core/errors';
import { cn } from '@/ui/cn';
import { formatDay, formatMoney } from '@/ui/format';
import { dayInZone } from '../../rules';
import { today } from '../../services/portfolio';
import { addStripeMethodAction, addTestMethodAction, makeDefaultAction, removeMethodAction, stopAutopayAction } from '../actions';
import { AUTOPAY_DAYS, nextRun } from '../autopay-days';
import { rentProviderName } from '../config';
import { finishStripeSetup } from '../methods';
import { cardRuleText, processingFee } from '../money-rules';
import { getPayment, leaseForPaying, methodName, moneyFor, refreshPayment } from '../payments';
import { unitLabel } from '../pdfs';
import { TEST_METHODS } from '../providers/simulator';
import { requireResident } from '../session';
import { AutopayForm } from '../ui/autopay-form';
import { ActionButton, PortalForm } from '../ui/forms';
import { btn, Choice, Choices, Fact, LinkButton, Note, Nothing, PageHead, Rows, Section, shortDay, Status, when } from '../ui/kit';
import { PayForm } from '../ui/pay-form';
import { ordinal, paymentState } from '../ui/words';
import { LeaseSwitch } from './payments';

const HOME = '/resident/payments';
const BACK = { href: HOME, label: 'Payments' };
const KIND = { bank: 'Bank account', credit: 'Credit card', debit: 'Debit card' } as const;

export async function PayPage({ leaseId }: { leaseId?: string }) {
  const { resident: r } = await requireResident();
  const lease = leaseForPaying(r, leaseId);
  const money = lease && (await moneyFor(r, lease));
  if (!lease || !money?.open || money.balance.maxCents <= 0) redirect(HOME);
  if (!money.methods.length) redirect(`${HOME}/methods/new?next=pay`);
  const { balance: b } = money;
  const coming = b.upcoming.find((u) => u.amountCents > 0);
  const amounts = [
    ...(b.dueCents > 0 ? [{ key: 'due', title: 'Everything due now', sub: `Due since ${shortDay(b.dueSince!)}`, cents: b.dueCents }] : []),
    ...(b.dueCents === 0 && b.next ? [{ key: 'next', title: coming?.description ?? 'Your next payment', sub: `Due ${shortDay(b.next.day)}`, cents: b.next.amountCents }] : []),
    ...(b.dueCents > 0 && coming && b.dueCents + coming.amountCents <= b.maxCents ? [{ key: 'both', title: `Everything due, and ${coming.description.replace(/^Rent/, 'rent')}`, cents: b.dueCents + coming.amountCents }] : []),
  ];
  const methods = money.methods.filter((m) => m.kind === 'bank' || money.settings.acceptCards).map((m) => ({ id: m.id, kind: m.kind, name: methodName(m) }));
  return (
    <>
      <PageHead title="Make a payment" back={BACK}><p className="text-[15px] text-r-ink-2">{unitLabel(lease)}</p></PageHead>
      <LeaseSwitch r={r} lease={lease} />
      <PayForm leaseId={lease.id} formKey={randomUUID()} amounts={amounts} maxCents={b.maxCents} methods={methods} fees={money.fees} />
    </>
  );
}

const STEPS = ['Sent', 'Clearing', 'Paid'];

export async function PaymentPage({ id }: { id: string }) {
  const { resident: r } = await requireResident();
  const load = () => getPayment(r, id).catch((error) => (error instanceof NotFoundError ? notFound() : Promise.reject(error)));
  let payment = await load();
  // Back from the bank's own confirmation page: ask how it went instead of waiting for the news.
  if (payment.status === 'created' && payment.providerRef) {
    await refreshPayment(r.ctx, payment.id);
    payment = await load();
  }
  const total = payment.amountCents + payment.feeCents;
  const state = paymentState(payment);
  const step = payment.status === 'created' ? 0 : payment.status === 'processing' ? 1 : 2;
  const settled = ['succeeded', 'refunded', 'returned'].includes(payment.status);
  const bad = payment.status === 'failed' || payment.status === 'returned';
  return (
    <div className="mx-auto max-w-xl">
      <PageHead title={payment.status === 'processing' || payment.status === 'created' ? 'Your payment is on its way' : payment.status === 'succeeded' ? 'Payment received' : state.label} back={BACK} />
      <p className="font-r-head text-[44px] leading-none font-semibold tracking-[-0.025em] tabular-nums sm:text-[56px]">{formatMoney(total)}</p>
      <div className="mt-6">
        {bad ? (
          <Note tone="bad" title={payment.failureReason ?? 'The bank refused the payment.'} action={<LinkButton size="sm" href={`${HOME}/pay`}>Pay again</LinkButton>}>
            {payment.status === 'failed' ? 'Nothing was charged, and your balance is still open.' : 'The amount is due again.'}
          </Note>
        ) : payment.status === 'refunded' ? (
          <p className="text-[17px] text-r-ink-2">We sent it back to {payment.methodLabel}.</p>
        ) : (
          <>
            <ol className="grid grid-cols-3 gap-2" aria-label="Progress">
              {STEPS.map((label, i) => (
                <li key={label} aria-current={i === step ? 'step' : undefined} className={cn('border-t-[3px] pt-2 text-sm', i <= step ? 'border-r-ink font-medium text-r-ink' : 'border-r-line text-r-ink-3')}>{label}</li>
              ))}
            </ol>
            <p className="mt-5 text-[17px] text-r-ink-2">
              {payment.status === 'succeeded' ? 'Thank you. It’s on your account.' : payment.methodKind === 'bank' ? 'Bank payments take about 4 business days to clear. It already counts as paid, so there’s nothing more to do.' : 'We’re waiting for the card company. It already counts as paid, so there’s nothing more to do.'}
            </p>
          </>
        )}
      </div>
      <dl className="mt-8 divide-y divide-r-line border-y border-r-line">
        <Fact label="Status"><Status tone={state.tone}>{state.label}</Status></Fact>
        <Fact label="Sent">{when(payment.submittedAt)}</Fact>
        {payment.settledAt ? <Fact label="Cleared">{formatDay(dayInZone(payment.settledAt))}</Fact> : null}
        <Fact label="From">{payment.methodLabel}</Fact>
        <Fact label="To your balance">{formatMoney(payment.amountCents)}</Fact>
        <Fact label={payment.methodKind === 'credit' ? 'Credit card fee' : 'Processing fee'}>{payment.feeCents ? formatMoney(payment.feeCents) : 'None'}</Fact>
        {payment.refundedCents ? <Fact label="Refunded">{formatMoney(payment.refundedCents + (payment.status === 'refunded' ? payment.feeCents : 0))}</Fact> : null}
        <Fact label="Number">{payment.number}</Fact>
      </dl>
      <div className="mt-8 flex flex-wrap items-center gap-6">
        {settled ? <a className={btn({ look: 'line' })} href={`/resident/files/receipt/${payment.id}`}>Download receipt</a> : <p className="text-sm text-r-ink-2">{bad ? '' : 'Your receipt will be here once it clears.'}</p>}
        <LinkButton look="quiet" size="text" href="/resident">Back to home</LinkButton>
      </div>
    </div>
  );
}

export async function AutopayPage({ leaseId }: { leaseId?: string }) {
  const { resident: r } = await requireResident();
  const lease = leaseForPaying(r, leaseId);
  const money = lease && (await moneyFor(r, lease));
  if (!lease || !money?.open) redirect(HOME);
  const { autopay, fees } = money;
  const methods = money.methods.filter((m) => m.kind === 'bank' || money.settings.acceptCards);
  if (!methods.length) redirect(`${HOME}/methods/new?next=autopay`);
  const now = new Date();
  return (
    <>
      <PageHead title="Autopay" back={BACK} />
      <LeaseSwitch r={r} lease={lease} />
      <div className="mb-10 max-w-xl space-y-4 empty:hidden">
        {autopay?.status === 'active' ? (
          <Note tone="ok" title={`On. The next payment is ${formatDay(money.autopayNext!)}`} action={<ActionButton look="line" size="sm" action={stopAutopayAction.bind(null, lease.id)} ask={{ title: 'Turn off autopay?', body: 'You will have to pay each month yourself. A payment already on its way still goes through.', yes: 'Turn off', no: 'Keep it on' }}>Turn off</ActionButton>} />
        ) : null}
        {autopay?.status === 'paused' ? <Note tone="warn" title="Paused after a payment that didn’t work">{autopay.pausedReason}. Choose an account and save to turn it back on.</Note> : null}
        {!autopay && money.paidByAnother ? <Note title="Someone on your lease already pays this automatically">If you turn it on too, whoever’s day comes first pays what is due.</Note> : null}
        {!autopay ? <p className="text-[17px] text-r-ink-2">We pay whatever is due on your balance, once a month. You get a message each time, and you can stop whenever you like.</p> : null}
      </div>
      <AutopayForm
        leaseId={lease.id}
        methods={methods.map((m) => ({ id: m.id, name: methodName(m), sub: m.kind === 'credit' ? `Credit card, with a fee of about ${formatMoney(processingFee('credit', lease.rentCents, fees))} a month` : `${KIND[m.kind]}, no fee` }))}
        days={AUTOPAY_DAYS.map((d) => ({ day: d, label: ordinal(d), first: formatDay(nextRun({ authorizedAt: now, dayOfMonth: d }, today())) }))}
        current={autopay ? { methodId: autopay.methodId, day: autopay.dayOfMonth, max: autopay.maxCents ? (autopay.maxCents / 100).toFixed(2) : '' } : null}
      />
    </>
  );
}

export async function MethodsPage({ added }: { added?: string }) {
  const { resident: r } = await requireResident();
  const lease = leaseForPaying(r);
  const money = lease && (await moneyFor(r, lease));
  if (!lease || !money?.open) redirect(HOME);
  return (
    <div className="max-w-2xl">
      <PageHead title="Bank accounts and cards" back={BACK}><LinkButton look="line" size="sm" href={`${HOME}/methods/new`}>Add another</LinkButton></PageHead>
      {added === 'no' ? <Note tone="warn" title="Nothing was added" className="mb-6">The page was closed before it finished. You can try again.</Note> : null}
      {money.methods.length ? (
        <Rows className="border-y border-r-line">
          {money.methods.map((m) => {
            const Icon = m.kind === 'bank' ? Landmark : CreditCard;
            return (
              <li key={m.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-5">
                <Icon className="size-6 shrink-0 text-r-ink-2" strokeWidth={1.5} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-medium">{methodName(m)}{m.isDefault ? <span className="ml-3 text-sm font-normal text-r-ink-2">Used first</span> : null}</p>
                  <p className="text-sm text-r-ink-2">{KIND[m.kind]}{m.expMonth && m.expYear ? `, expires ${String(m.expMonth).padStart(2, '0')}/${String(m.expYear).slice(2)}` : ''}{m.kind === 'credit' ? '' : ', no fee'}</p>
                </div>
                <div className="flex w-full gap-6 pl-10 sm:w-auto sm:pl-0">
                  {m.isDefault ? null : <ActionButton action={makeDefaultAction.bind(null, m.id)}>Use first</ActionButton>}
                  <ActionButton action={removeMethodAction.bind(null, m.id)} ask={{ title: `Remove ${methodName(m)}?`, body: 'Payments already made with it stay in your history.', yes: 'Remove' }}>Remove</ActionButton>
                </div>
              </li>
            );
          })}
        </Rows>
      ) : (
        <Nothing title="No accounts saved yet">A bank account is free to use. Cards work too.</Nothing>
      )}
      <p className="mt-6 text-sm text-r-ink-2">We never see or keep your full account or card number. Our payment company holds it, and we keep the last four digits.</p>
    </div>
  );
}

export async function AddMethodPage({ next }: { next?: string }) {
  const { resident: r } = await requireResident();
  const lease = leaseForPaying(r);
  const money = lease && (await moneyFor(r, lease));
  if (!lease || !money?.open) redirect(HOME);
  const test = rentProviderName(r.ctx.environment) === 'simulator';
  const choices = TEST_METHODS.filter((m) => m.kind === 'bank' || money.settings.acceptCards);
  return (
    <div className="max-w-xl">
      <PageHead title="Add a bank account or card" back={next === 'pay' && money.methods.length ? { href: `${HOME}/pay`, label: 'Make a payment' } : BACK} />
      <dl className="mb-10 divide-y divide-r-line border-y border-r-line">
        <Fact label="Bank account">{money.fees.bankFeeCents ? formatMoney(money.fees.bankFeeCents) : 'Free'}</Fact>
        {money.settings.acceptCards ? <><Fact label="Debit card">Free</Fact><Fact label="Credit card">{cardRuleText('credit', money.fees)}</Fact></> : null}
      </dl>
      {test ? (
        <PortalForm action={addTestMethodAction.bind(null, next ?? '')} submit="Add account" keep>
          <Choices legend="Choose a pretend account" hint="This is test mode, so nobody types real bank or card numbers. Each one behaves differently.">
            <div className="space-y-2.5">{choices.map((m, i) => <Choice key={m.key} name="choice" value={m.key} defaultChecked={i === 0} title={`${m.label} ••${m.last4}`} sub={`${KIND[m.kind]}. ${m.note}`} />)}</div>
          </Choices>
        </PortalForm>
      ) : (
        <>
          <p className="mb-6 text-[17px] text-r-ink-2">You’ll add it on a secure page from Stripe, our payment company. Sign in to your bank there, or type your card.</p>
          <ActionButton look="main" size="md" action={addStripeMethodAction}>Continue to Stripe</ActionButton>
        </>
      )}
      <Section title="Is it safe?" className="mt-14">
        <p className="pt-4 text-[15px] text-r-ink-2">Your bank and card details go straight to the payment company. Student Agencies only sees the bank’s or card’s name and the last four digits.</p>
      </Section>
    </div>
  );
}

/** Where Stripe's page sends people back to. */
export async function MethodAddedPage({ setup }: { setup?: string }): Promise<never> {
  const { resident: r } = await requireResident();
  const method = setup ? await finishStripeSetup(r, setup) : null;
  redirect(method ? `${HOME}/methods` : `${HOME}/methods?added=no`);
}

