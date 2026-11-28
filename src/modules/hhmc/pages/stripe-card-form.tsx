'use client';

/**
 * The customer's card form: Stripe's own Payment Element, loaded from js.stripe.com.
 *
 * The card number, expiry and security code are typed into fields that belong to Stripe (they
 * are inside Stripe's iframes): they go from the customer's browser straight to Stripe and never
 * touch this page's code or our server. What we get back is an opaque id.
 *
 * Two steps, so the customer sees exactly what they will pay BEFORE paying:
 *   1. Card details  → Stripe tells us if it is a credit or a debit card.
 *   2. Review        → amount, credit card fee (credit cards only), total → Pay.
 * If the bank asks for approval (3-D Secure), Stripe shows it and we then ask Stripe what happened.
 * Closing the page at any point is safe: Stripe also tells our server directly (the webhook).
 */
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/ui/button';
import { formatMoney } from '@/ui/format';
import { cardFinishLinkAction, cardPayLinkAction, cardQuoteLinkAction, type CardQuoteResult } from '../actions';

// The few parts of Stripe.js this form uses (the script is loaded at run time, not bundled).
type StripeError = { message?: string };
type StripeElement = { mount(target: HTMLElement): void; destroy(): void; clear?(): void; on(event: 'ready', handler: () => void): void };
type StripeElements = {
  create(type: 'payment' | 'address', options?: Record<string, unknown>): StripeElement;
  update(options: { amount: number }): void;
  submit(): Promise<{ error?: StripeError }>;
};
type StripeClient = {
  elements(options: Record<string, unknown>): StripeElements;
  createConfirmationToken(options: { elements: StripeElements; params?: Record<string, unknown> }): Promise<{ error?: StripeError; confirmationToken?: { id: string } }>;
  handleNextAction(options: { clientSecret: string }): Promise<{ error?: StripeError }>;
};
declare global {
  interface Window {
    Stripe?: (publishableKey: string) => StripeClient;
  }
}

// The Stripe.js release that goes with the server's Stripe API version (…endive).
const STRIPE_JS = 'https://js.stripe.com/endive/stripe.js';
let stripeScript: Promise<void> | null = null;

function loadStripeScript(): Promise<void> {
  if (window.Stripe) return Promise.resolve();
  stripeScript ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = STRIPE_JS;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      stripeScript = null;
      reject(new Error('Stripe did not load'));
    };
    document.head.appendChild(script);
  });
  return stripeScript;
}

type Quote = Extract<CardQuoteResult, { ok: true }>['quote'];
type Step = 'loading' | 'card' | 'review' | 'paying' | 'done' | 'unavailable';

export function StripeCardForm({
  token,
  publishableKey,
  baseCents,
  what,
  feePercent,
  brandColor,
  testMode,
}: {
  /** The customer's link token: the server knows from it what is being paid. */
  token: string;
  publishableKey: string;
  /** The amount before any card fee. */
  baseCents: number;
  /** "Deposit" or "Balance due". */
  what: string;
  /** 4 for 4% on credit cards; null when this estimate or invoice has no card fee. */
  feePercent: number | null;
  brandColor: string;
  testMode: boolean;
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>('loading');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const stripeRef = useRef<StripeClient | null>(null);
  const elementsRef = useRef<StripeElements | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const addressRef = useRef<HTMLDivElement>(null);
  // One key per attempt: a double click or a retry after a network error can never charge twice.
  const attemptRef = useRef<string>('');
  const newAttempt = () => {
    attemptRef.current = crypto.randomUUID();
  };

  useEffect(() => {
    let cancelled = false;
    const mounted: StripeElement[] = [];
    newAttempt();
    loadStripeScript()
      .then(() => {
        if (cancelled || !window.Stripe || !cardRef.current || !addressRef.current) return;
        const stripe = window.Stripe(publishableKey);
        const elements = stripe.elements({
          mode: 'payment',
          amount: Math.max(baseCents, 50),
          currency: 'usd',
          // Cards only; the card is kept on file for the balance after the move.
          allowedPaymentMethodTypes: ['card'],
          setupFutureUsage: 'off_session',
          paymentMethodCreation: 'manual',
          appearance: { theme: 'stripe', variables: { colorPrimary: brandColor, borderRadius: '6px', fontSizeBase: '16px' } },
        });
        const address = elements.create('address', { mode: 'billing', display: { name: 'full' } });
        const payment = elements.create('payment', { layout: 'tabs', wallets: { applePay: 'never', googlePay: 'never' } });
        address.mount(addressRef.current);
        payment.mount(cardRef.current);
        mounted.push(address, payment);
        payment.on('ready', () => {
          if (!cancelled) setStep((s) => (s === 'loading' ? 'card' : s));
        });
        stripeRef.current = stripe;
        elementsRef.current = elements;
      })
      .catch(() => {
        if (!cancelled) setStep('unavailable');
      });
    return () => {
      cancelled = true;
      for (const element of mounted) element.destroy();
    };
  }, [publishableKey, baseCents, brandColor]);

  /** Hands the typed card to Stripe and gets back an id for it. Nothing is charged. */
  const tokenize = useCallback(async (): Promise<string | null> => {
    const stripe = stripeRef.current;
    const elements = elementsRef.current;
    if (!stripe || !elements) return null;
    const checked = await elements.submit();
    if (checked.error) {
      setError(checked.error.message ?? 'Check your card details.');
      return null;
    }
    const created = await stripe.createConfirmationToken({ elements });
    if (created.error || !created.confirmationToken) {
      setError(created.error?.message ?? 'Check your card details.');
      return null;
    }
    return created.confirmationToken.id;
  }, []);

  async function review() {
    setBusy(true);
    setError(null);
    try {
      const id = await tokenize();
      if (!id) return;
      const result = await cardQuoteLinkAction(token, id);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setQuote(result.quote);
      setStep('review');
    } catch {
      setError('We could not reach the payment service. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  function declined(message: string) {
    // A refused card is a finished attempt: the next try is a new one.
    newAttempt();
    setError(message);
    setQuote(null);
    setStep('card');
  }

  async function pay() {
    const stripe = stripeRef.current;
    const elements = elementsRef.current;
    if (!stripe || !elements || !quote) return;
    setBusy(true);
    setError(null);
    setStep('paying');
    try {
      // The form now knows the exact total (with the fee, if any) before the card is used.
      elements.update({ amount: quote.totalCents });
      const id = await tokenize();
      if (!id) {
        setStep('card');
        return;
      }
      let result = await cardPayLinkAction(token, { confirmationTokenId: id, attemptKey: attemptRef.current, expectedTotalCents: quote.totalCents });
      if (result.ok && result.status === 'requires_action') {
        // The bank wants the cardholder to approve it (3-D Secure). Stripe shows that step.
        const paymentIntentId = result.paymentIntentId;
        await stripe.handleNextAction({ clientSecret: result.clientSecret });
        // Whatever the browser says, Stripe has the truth: ask the server to check.
        result = await cardFinishLinkAction(token, paymentIntentId);
      }
      if (!result.ok) {
        // Not a decline (a lost connection, a changed total): the same attempt can be sent again.
        setError(result.message);
        setStep('review');
        return;
      }
      if (result.status === 'failed') {
        declined(result.message);
        return;
      }
      if (result.status === 'requires_action') {
        declined('The bank still needs you to approve this payment. Please try again.');
        return;
      }
      setSuccess(result.message);
      setStep('done');
      router.refresh();
    } catch {
      setError('We lost the connection while paying. Do not worry: you will not be charged twice. Press Pay again, or reload the page to see if the payment went through.');
      setStep('review');
    } finally {
      setBusy(false);
    }
  }

  const formHidden = step === 'review' || step === 'paying' || step === 'done' || step === 'unavailable';
  return (
    <div className="space-y-3" data-testid="stripe-card-form">
      {testMode ? (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="stripe-test-note">
          <strong>Test mode: no real card is charged.</strong> Use the test card 4242 4242 4242 4242, any future expiry date, any 3-digit security code and any ZIP.
        </p>
      ) : null}
      <p className="text-sm text-zinc-700" data-testid="card-fee-policy">
        {feePercent
          ? `Paying with a credit card adds a ${feePercent}% card fee. Debit cards have no fee. You will see the exact total before you pay.`
          : 'There is no card fee on this payment.'}
      </p>

      {step === 'unavailable' ? (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          The card form could not load. Check your connection, switch off any ad blocker for this page, and reload.
        </p>
      ) : null}

      {/* Stripe's own fields. Kept mounted (only hidden) during the review, so the card stays entered. */}
      <div className={formHidden ? 'hidden' : 'space-y-3'}>
        {step === 'loading' ? <p className="text-sm text-zinc-500">Loading the secure card form…</p> : null}
        <div>
          <p className="mb-1 text-xs font-medium text-zinc-700">Cardholder name and billing address</p>
          <div ref={addressRef} />
        </div>
        <div>
          <p className="mb-1 text-xs font-medium text-zinc-700">Card</p>
          <div ref={cardRef} />
        </div>
      </div>

      {error ? (
        <p role="alert" data-testid="card-error" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      ) : null}

      {step === 'card' ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-zinc-500">Your card details go straight to Stripe, our card processor. We never see or store your card number.</p>
          <Button type="button" variant="primary" size="md" disabled={busy} onClick={review} className="min-h-11">
            {busy ? 'Checking…' : 'Continue to review'}
          </Button>
        </div>
      ) : null}

      {(step === 'review' || step === 'paying') && quote ? (
        <div className="space-y-3 rounded-md border border-zinc-200 p-3" data-testid="card-review">
          <p className="text-sm font-medium text-zinc-900">Review your payment</p>
          <dl className="space-y-1 text-sm tabular-nums">
            <div className="flex justify-between gap-3"><dt>{what}</dt><dd data-testid="review-base">{formatMoney(quote.baseCents)}</dd></div>
            <div className="flex justify-between gap-3">
              <dt>{quote.feeCents > 0 ? `Credit card fee (${quote.feePercent}%)` : quote.funding === 'debit' ? 'Card fee (debit card: none)' : 'Card fee'}</dt>
              <dd data-testid="review-fee">{formatMoney(quote.feeCents)}</dd>
            </div>
            <div className="flex justify-between gap-3 border-t border-zinc-200 pt-1 text-base font-semibold"><dt>Total to pay now</dt><dd data-testid="review-total">{formatMoney(quote.totalCents)}</dd></div>
          </dl>
          <p className="text-xs text-zinc-600">{`${quote.card} · ${quote.funding === 'credit' ? 'credit card' : quote.funding === 'debit' ? 'debit card' : quote.funding === 'prepaid' ? 'prepaid card' : 'card'}. The card is kept on file with Stripe for the balance after your move.`}</p>
          <div className="flex flex-wrap justify-between gap-2">
            <Button type="button" variant="secondary" size="md" disabled={busy} className="min-h-11" onClick={() => { setQuote(null); setError(null); setStep('card'); }}>
              Use a different card
            </Button>
            <Button type="button" variant="primary" size="md" disabled={busy} onClick={pay} className="min-h-11" data-testid="pay-now">
              {step === 'paying' ? 'Paying…' : `Pay ${formatMoney(quote.totalCents)}`}
            </Button>
          </div>
        </div>
      ) : null}

      {step === 'done' && success ? (
        <p role="status" data-testid="card-success" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-900">
          {success}
        </p>
      ) : null}
    </div>
  );
}
