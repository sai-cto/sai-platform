'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { checkPaymentLinkAction } from '../actions';

/**
 * Shown instead of the payment form while an earlier card payment is held for review or got no
 * answer: paying again now could charge the customer twice.
 */
export function CheckPayment({ token, preview }: { token: string; preview: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function check() {
    if (busy || preview) return;
    setBusy(true);
    try {
      setMessage((await checkPaymentLinkAction(token)).message);
      router.refresh();
    } catch {
      setMessage('The connection was lost. Please try again in a minute.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4" data-testid="payment-pending">
      <p className="text-xl font-semibold text-amber-950">Your card payment is being checked</p>
      <p className="text-xl text-amber-950">Please do not pay again. This page shows the result as soon as the card company confirms it.</p>
      <button type="button" onClick={check} disabled={busy || preview} className="inline-flex min-h-11 items-center rounded-md border border-zinc-400 bg-white px-4 text-xl font-medium disabled:opacity-50">
        {busy ? 'Checking…' : 'Check my payment'}
      </button>
      <p role="status" className="text-xl text-amber-950">{message}</p>
    </div>
  );
}
