'use client';

import { Landmark, CreditCard as CardIcon } from 'lucide-react';
import Link from 'next/link';
import { useActionState, useState, useTransition, type FormEvent } from 'react';
import { formatMoney } from '@/ui/format';
import { payAction } from '../actions';
import { processingFee, type FeeRules } from '../money-rules';
import type { MethodKind } from '../schema';
import { Answer, Working } from './forms';
import { btn, Choice, Choices, Fact, inputClass, LinkButton } from './kit';

export type PayMethod = { id: string; kind: MethodKind; name: string };
type Amount = { key: string; title: string; sub?: string; cents: number };

const centsOf = (raw: string): number | null => {
  const value = raw.replace(/[$,\s]/g, '');
  return /^\d{1,6}(\.\d{1,2})?$/.test(value) ? Math.round(Number(value) * 100) : null;
};

/** Amount, account, and the whole cost before anything is charged. `formKey` makes it one payment however often it is sent. */
export function PayForm({ leaseId, formKey, amounts, maxCents, methods, fees }: { leaseId: string; formKey: string; amounts: Amount[]; maxCents: number; methods: PayMethod[]; fees: FeeRules }) {
  const [key] = useState(formKey);
  const [choice, setChoice] = useState(amounts[0]?.key ?? 'other');
  const [other, setOther] = useState('');
  const [methodId, setMethodId] = useState(methods[0]?.id ?? '');
  const [state, send, sending] = useActionState(payAction, null);
  const [, start] = useTransition();

  const cents = choice === 'other' ? centsOf(other) : (amounts.find((a) => a.key === choice)?.cents ?? null);
  const method = methods.find((m) => m.id === methodId);
  const fee = cents && method ? processingFee(method.kind, cents, fees) : 0;
  const tooMuch = cents !== null && cents > maxCents;

  function submit(confirmed: boolean) {
    if (sending) return;
    const form = new FormData();
    form.set('leaseId', leaseId);
    form.set('key', key);
    form.set('amount', choice === 'other' ? other : String((cents ?? 0) / 100));
    form.set('methodId', methodId);
    if (confirmed) form.set('confirmed', 'yes');
    start(() => send(form));
  }
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    submit(false);
  };

  return (
    <form onSubmit={onSubmit} className="grid gap-x-14 gap-y-10 lg:grid-cols-[1.35fr_1fr]">
      <div className="space-y-10">
        <Choices legend="How much?">
          <div className="space-y-2.5">
            {amounts.map((a) => <Choice key={a.key} name="amount" value={a.key} checked={choice === a.key} onChange={() => setChoice(a.key)} title={a.title} sub={a.sub} right={formatMoney(a.cents)} />)}
            <Choice name="amount" value="other" checked={choice === 'other'} onChange={() => setChoice('other')} title="Another amount" sub={`Up to ${formatMoney(maxCents)}, the rest of your lease`} />
            {choice === 'other' ? (
              <div className="relative pt-1">
                <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center pt-1 text-base text-r-ink-2" aria-hidden="true">$</span>
                <input autoFocus inputMode="decimal" autoComplete="off" aria-label="Amount in dollars" aria-invalid={tooMuch || undefined} placeholder="0.00" value={other} onChange={(e) => setOther(e.target.value)} className={`${inputClass} pl-8 tabular-nums`} />
              </div>
            ) : null}
            {tooMuch ? <p role="alert" className="text-sm text-r-red-ink">The most you can pay is {formatMoney(maxCents)}.</p> : null}
          </div>
        </Choices>

        <Choices legend="From which account?" hint={fees.bankFeeCents ? undefined : "Bank accounts and debit cards are free. Credit cards have a fee, which we pass on at cost."}>
          <div className="space-y-2.5">
            {methods.map((m) => {
              const cost = cents ? processingFee(m.kind, cents, fees) : null;
              const Icon = m.kind === 'bank' ? Landmark : CardIcon;
              return (
                <Choice
                  key={m.id} name="methodId" value={m.id} checked={methodId === m.id} onChange={() => setMethodId(m.id)}
                  title={<span className="flex items-center gap-2.5"><Icon className="size-[18px] text-r-ink-2" strokeWidth={1.6} aria-hidden="true" />{m.name}</span>}
                  sub={m.kind === 'bank' ? 'Takes about 4 business days to clear' : m.kind === 'debit' ? 'Debit card, goes through right away' : 'Credit card, goes through right away'}
                  right={<span className="text-sm text-r-ink-2">{cost === null ? '' : cost === 0 ? 'No fee' : `+ ${formatMoney(cost)}`}</span>}
                />
              );
            })}
            <p className="pt-1"><Link href="/resident/payments/methods/new?next=pay" className={btn({ look: 'quiet', size: 'text' })}>{methods.length ? 'Use another account or card' : 'Add a bank account or card'}</Link></p>
          </div>
        </Choices>
      </div>

      <div className="lg:sticky lg:top-24 lg:self-start">
        <div className="rounded-2xl bg-r-wash p-6">
          <dl className="divide-y divide-r-line">
            <Fact label="To your balance">{formatMoney(cents ?? 0)}</Fact>
            <Fact label={method?.kind === 'credit' ? 'Credit card fee' : 'Processing fee'}>{fee ? formatMoney(fee) : 'None'}</Fact>
            <Fact label="Total" strong>{formatMoney((cents ?? 0) + fee)}</Fact>
          </dl>
          {state?.confirm ? (
            <div role="alert" className="mt-4 space-y-4">
              <p className="text-[15px] text-r-ink">{state.message}</p>
              <div className="flex flex-wrap gap-3">
                <button type="button" onClick={() => submit(true)} disabled={sending} className={btn({ size: 'sm' })}>{sending ? <Working /> : null}Pay it again</button>
                <LinkButton look="line" size="sm" href="/resident/payments">Don’t pay</LinkButton>
              </div>
            </div>
          ) : (
            <>
              <button type="submit" disabled={sending || !cents || !method || tooMuch} className={`${btn()} mt-4 w-full`}>
                {sending ? <Working /> : null}
                {cents ? `Pay ${formatMoney(cents + fee)}` : 'Pay'}
              </button>
              <div className="mt-3"><Answer result={state} /></div>
              {method ? (
                <p className="mt-3 text-sm text-r-ink-2">
                  {method.kind === 'bank' ? `By pressing Pay you allow Student Agencies Properties, Inc. to take ${formatMoney((cents ?? 0) + fee)} from ${method.name} once, today or on the next business day.` : `By pressing Pay you allow Student Agencies Properties, Inc. to charge ${formatMoney((cents ?? 0) + fee)} to ${method.name} once, now.`}
                </p>
              ) : null}
            </>
          )}
        </div>
      </div>
    </form>
  );
}
