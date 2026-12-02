'use client';

/** "Show payment details": asks the server for one card's details (the server logs the look). */
import { useState, useTransition } from 'react';
import { Button } from '@/ui/button';
import type { RevealCardResult } from '../actions';

export function RevealCard({ action }: { action: () => Promise<RevealCardResult> }) {
  const [details, setDetails] = useState<Extract<RevealCardResult, { ok: true }>['details'] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (details) {
    const rows: [string, string][] = [
      ['Cardholder name', details.cardholderName ?? '—'],
      ['Billing address', details.billingAddress.join(', ') || '—'],
      ['Card', `${details.brand} •••• ${details.last4}`],
      ['Expires', details.expiry],
      ['Credit or debit (as the customer said)', details.funding],
      ['Held by', details.processor],
      ['Customer profile ID', details.customerRef ?? '—'],
      ['Payment profile ID', details.paymentRef ?? '—'],
    ];
    return (
      <div className="w-full rounded-md border border-zinc-200 bg-zinc-50 p-3" data-testid="card-details">
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {rows.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-zinc-500">{label}</dt>
              <dd className="break-words text-zinc-900">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-zinc-500">This look was recorded in the activity log.</span>
          <Button variant="ghost" size="sm" onClick={() => setDetails(null)}>Hide</Button>
        </div>
      </div>
    );
  }
  return (
    <span className="inline-flex items-center gap-2">
      <Button
        variant="secondary"
        size="sm"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await action();
            if (result.ok) {
              setError(null);
              setDetails(result.details);
            } else setError(result.message);
          })
        }
      >
        {pending ? 'Loading…' : 'Show payment details'}
      </Button>
      {error ? <span role="alert" className="text-xs text-red-700">{error}</span> : null}
    </span>
  );
}
