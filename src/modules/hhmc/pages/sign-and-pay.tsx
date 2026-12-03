'use client';

/**
 * The customer's one-page form: sign the estimate and pay the deposit with ONE button, or pay an
 * invoice (a new card, or the card on file).
 *
 * The card is typed into Authorize.net's own hosted form (Accept.js "AcceptUI": a frame served by
 * Authorize.net). The number and security code go from the customer's browser straight to
 * Authorize.net and never touch this page's code or our server: we get a one-time token back.
 *
 * Authorize.net does not tell us whether a card is credit or debit, so the customer chooses; the
 * card fee (credit cards only) and the exact total are on the button before they press it.
 */
import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { formatMoney } from '@/ui/format';
import { inputClass } from '@/ui/layout';
import { payLinkAction, signAndPayLinkAction, type LinkCardInput, type LinkPayResult } from '../actions';

export type SignPart = {
  consentText: string;
  clauses: { key: string; title: string; text: string; links?: { label: string; url: string }[] }[];
  intent: string;
};

export type CardFormProps = {
  token: string;
  mode: 'authorizenet' | 'mock' | 'off';
  /** Authorize.net's hosted form (null when it cannot be shown right now). */
  anet: { apiLoginId: string; clientKey: string; scriptUrl: string; sandbox: boolean } | null;
  /** Present while the estimate still has to be signed. */
  sign: SignPart | null;
  kind: 'deposit' | 'invoice';
  /** What is paid by debit card (no fee) and by credit card (with the fee, when it is on). */
  debitTotalCents: number;
  creditTotalCents: number;
  feeLabel: string | null;
  billing: { firstName: string; lastName: string; address: string; city: string; state: string; zip: string };
  savedCard: { label: string; totalCents: number } | null;
  brandColor: string;
};

type AcceptResponse = {
  opaqueData?: { dataDescriptor: string; dataValue: string };
  messages?: { resultCode: string; message?: { code: string; text: string }[] };
  encryptedCardData?: { cardNumber?: string };
};

declare global {
  interface Window {
    saiAcceptResponse?: (response: AcceptResponse) => void;
  }
}

const btn = 'inline-flex min-h-11 w-full items-center justify-center rounded-md px-4 py-2 text-base font-semibold text-white disabled:opacity-50 sm:w-auto';

export function SignAndPay(p: CardFormProps) {
  const router = useRouter();
  const id = useId();
  // One key per attempt: a double tap sends the same key, so the card is charged once.
  const [attemptKey, setAttemptKey] = useState(() => crypto.randomUUID());
  const [consent, setConsent] = useState(false);
  const [initials, setInitials] = useState<Record<string, string>>({});
  const [name, setName] = useState('');
  const [funding, setFunding] = useState<'credit' | 'debit' | ''>('');
  const [billing, setBilling] = useState(p.billing);
  const [cardChoice, setCardChoice] = useState<'saved' | 'new'>(p.savedCard ? 'saved' : 'new');
  const [opaque, setOpaque] = useState<{ dataDescriptor: string; dataValue: string } | null>(null);
  const [cardLabel, setCardLabel] = useState('');
  const [mockCard, setMockCard] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const acceptButton = useRef<HTMLButtonElement>(null);


  // Authorize.net's script binds to the button with class "AcceptUI" when it loads.
  const anet = p.mode === 'authorizenet' ? p.anet : null;
  useEffect(() => {
    if (!anet) return;
    window.saiAcceptResponse = (response) => {
      if (response.messages?.resultCode !== 'Ok' || !response.opaqueData) {
        setError(response.messages?.message?.map((m) => m.text).join(' ') || 'The card details could not be used. Please try again.');
        return;
      }
      setError('');
      setOpaque(response.opaqueData);
      setCardLabel(`Card ending ${(response.encryptedCardData?.cardNumber ?? '').slice(-4)}`);
    };
    if (document.querySelector(`script[src="${anet.scriptUrl}"]`)) return;
    const script = document.createElement('script');
    script.src = anet.scriptUrl;
    script.charset = 'utf-8';
    script.async = true;
    document.body.appendChild(script);
  }, [anet]);

  const usingSaved = p.kind === 'invoice' && cardChoice === 'saved' && p.savedCard !== null;
  const total = usingSaved ? p.savedCard!.totalCents : p.mode === 'mock' ? p.creditTotalCents : funding === 'credit' ? p.creditTotalCents : funding === 'debit' ? p.debitTotalCents : null;
  const signReady = !p.sign || (consent && p.sign.clauses.every((c) => (initials[c.key] ?? '').trim()) && name.trim().length >= 2);
  const cardReady =
    p.mode === 'off' ||
    usingSaved ||
    p.mode === 'mock' ||
    (opaque !== null && funding !== '' && billing.firstName.trim() && billing.lastName.trim() && billing.address.trim() && billing.zip.trim());
  const ready = signReady && cardReady && attemptKey && !busy;
  // What is still missing before the button works (shown as a progress line, and under the button).
  const initialled = p.sign ? p.sign.clauses.filter((c) => (initials[c.key] ?? '').trim()) : [];
  const stillNeeded = p.sign
    ? [
        ...(consent ? [] : ['agree to sign electronically']),
        ...p.sign.clauses.filter((c) => !(initials[c.key] ?? '').trim()).map((c) => `initials: ${c.title}`),
        ...(name.trim().length >= 2 ? [] : ['your typed name']),
      ]
    : [];

  const label = useMemo(() => {
    const amount = total !== null && p.mode !== 'off' ? ` ${formatMoney(total)}` : '';
    if (p.sign && p.kind === 'deposit') return p.mode === 'off' ? 'Sign estimate' : `Sign and pay deposit${amount}`;
    return p.kind === 'deposit' ? `Pay deposit${amount}` : `Pay${amount}`;
  }, [p.sign, p.kind, p.mode, total]);

  async function submit() {
    if (!ready) return;
    setBusy(true);
    setError('');
    const card: LinkCardInput | null =
      p.mode === 'off'
        ? null
        : usingSaved
          ? { kind: 'saved', attemptKey, expectedTotalCents: total ?? 0 }
          : p.mode === 'mock'
            ? { kind: 'mock', cardToken: mockCard, attemptKey }
            : { kind: 'authorizenet', opaque: opaque!, funding, billing, attemptKey, expectedTotalCents: total ?? 0 };
    let result: LinkPayResult;
    try {
      result = p.sign ? await signAndPayLinkAction(p.token, { consent, initials, signatureName: name, card }) : await payLinkAction(p.token, card!);
    } catch {
      result = { ok: false, message: 'The connection was lost. Reload the page: if the payment went through, it will show there.' };
    }
    setBusy(false);
    if (result.ok && result.status === 'succeeded') {
      setDone(result.message);
      router.refresh();
      return;
    }
    // A refused card: the token is used up, and the next try is a new attempt.
    setOpaque(null);
    setCardLabel('');
    setAttemptKey(crypto.randomUUID());
    setError(result.message);
    if (result.ok) router.refresh();
  }

  if (done)
    return (
      <p role="status" className="rounded-md bg-emerald-50 p-3 text-sm font-medium text-emerald-900" data-testid="pay-done">
        {done}
      </p>
    );

  return (
    <div className="space-y-5" data-testid="sign-and-pay">
      {p.sign ? (
        <section className="space-y-4" aria-label="Sign">
          <div className="rounded-md bg-zinc-50 p-3 ring-1 ring-zinc-200 ring-inset" data-testid="sign-progress" aria-live="polite">
            <p className="text-sm font-semibold text-zinc-900">{`Initials: ${initialled.length} of ${p.sign.clauses.length} done`}</p>
            <ol className="mt-2 flex flex-wrap gap-1.5 text-xs">
              {p.sign.clauses.map((c) => {
                const done = Boolean((initials[c.key] ?? '').trim());
                return (
                  <li key={c.key}>
                    <a href={`#${id}-${c.key}`} className={`inline-flex min-h-8 items-center gap-1 rounded-full px-2.5 font-medium ring-1 ring-inset ${done ? 'bg-emerald-100 text-emerald-900 ring-emerald-300' : 'bg-white text-zinc-800 ring-zinc-300'}`}>
                      <span aria-hidden>{done ? '✓' : '○'}</span>
                      {c.title}
                      <span className="sr-only">{done ? ' (done)' : ' (still needed)'}</span>
                    </a>
                  </li>
                );
              })}
            </ol>
          </div>
          <details className="rounded-md border border-zinc-200 p-3 text-sm">
            <summary className="min-h-11 cursor-pointer font-medium sm:min-h-0">About signing electronically (please read)</summary>
            <p className="mt-2 whitespace-pre-wrap text-zinc-700">{p.sign.consentText}</p>
          </details>
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={consent} onChange={(e) => setConsent(e.target.checked)} data-testid="esign-consent" />
            <span>I agree to sign electronically and to receive this estimate and its records electronically, as explained above.</span>
          </label>
          {p.sign.clauses.map((c) => (
            <div key={c.key} className={`scroll-mt-24 rounded-md border p-3 text-sm ${(initials[c.key] ?? '').trim() ? 'border-emerald-300' : 'border-zinc-200'}`}>
              <p className="font-medium">{c.title}</p>
              <p className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap text-zinc-700">{c.text.split('\n- ')[0]}</p>
              {c.links?.length ? (
                <ul className="mt-1 space-y-1">
                  {c.links.map((l) => (
                    <li key={l.url}>
                      <a className="inline-flex min-h-11 items-center underline sm:min-h-0" href={l.url} target="_blank" rel="noopener noreferrer">{`${l.label} ↗`}</a>
                    </li>
                  ))}
                </ul>
              ) : null}
              <label className="mt-2 flex flex-wrap items-center gap-2" htmlFor={`${id}-${c.key}`}>
                <span className="text-zinc-700">I have read this section. My initials:</span>
                <input
                  id={`${id}-${c.key}`}
                  data-testid={`initials-${c.key}`}
                  autoComplete="off"
                  maxLength={6}
                  className={`${inputClass} max-w-28`}
                  value={initials[c.key] ?? ''}
                  onChange={(e) => setInitials({ ...initials, [c.key]: e.target.value })}
                />
              </label>
            </div>
          ))}
          <div className="space-y-2 text-sm">
            <p className="text-zinc-700">{p.sign.intent}</p>
            <label className="block" htmlFor={`${id}-name`}>
              <span className="mb-1 block font-medium">Type your full name to sign</span>
              <input id={`${id}-name`} data-testid="signature-name" autoComplete="name" className={`${inputClass} font-serif text-lg italic sm:text-lg`} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <p className="text-xs text-zinc-500">We record the time you sign, your IP address and your browser, with a fingerprint of exactly what you signed.</p>
          </div>
        </section>
      ) : null}

      {p.mode === 'off' ? (
        <p className="text-sm text-zinc-700">Online card payment isn&apos;t available yet. We&apos;ll arrange payment with you directly.</p>
      ) : (
        <section className="space-y-3" aria-label="Payment">
          <h2 className="text-base font-semibold">{p.kind === 'deposit' ? 'Deposit' : 'Payment'}</h2>
          {p.savedCard && p.kind === 'invoice' ? (
            <fieldset className="space-y-2 text-sm">
              <legend className="sr-only">Card</legend>
              <label className="flex min-h-11 items-center gap-3">
                <input type="radio" name={`${id}-choice`} className="size-5" checked={cardChoice === 'saved'} onChange={() => setCardChoice('saved')} />
                <span>{`Use my card on file: ${p.savedCard.label} (${formatMoney(p.savedCard.totalCents)})`}</span>
              </label>
              <label className="flex min-h-11 items-center gap-3">
                <input type="radio" name={`${id}-choice`} className="size-5" checked={cardChoice === 'new'} onChange={() => setCardChoice('new')} />
                <span>Enter a different card</span>
              </label>
            </fieldset>
          ) : null}

          {usingSaved ? null : p.mode === 'mock' ? (
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Card (test mode)</span>
              <select className={inputClass} value={mockCard} onChange={(e) => setMockCard(e.target.value)} data-testid="mock-card">
                <option value="">Test card ending 4242 (approved)</option>
                <option value="mock_declined">Test card that is declined</option>
              </select>
              <span className="mt-1 block text-xs text-zinc-500">{`No real card is charged. Total ${formatMoney(p.creditTotalCents)}.`}</span>
            </label>
          ) : !anet ? (
            <p className="text-sm text-red-800">The card form could not be loaded right now. Please reload the page in a minute, or reply to our email.</p>
          ) : (
            <>
              <fieldset className="space-y-2 text-sm">
                <legend className="mb-1 font-medium">Type of card</legend>
                <label className="flex min-h-11 items-center gap-3 rounded-md border border-zinc-200 px-3">
                  <input type="radio" name={`${id}-funding`} className="size-5" checked={funding === 'credit'} onChange={() => setFunding('credit')} data-testid="funding-credit" />
                  <span className="flex-1">{`Credit card${p.feeLabel ? ` (${p.feeLabel})` : ''}`}</span>
                  <span className="tabular-nums font-medium">{formatMoney(p.creditTotalCents)}</span>
                </label>
                <label className="flex min-h-11 items-center gap-3 rounded-md border border-zinc-200 px-3">
                  <input type="radio" name={`${id}-funding`} className="size-5" checked={funding === 'debit'} onChange={() => setFunding('debit')} data-testid="funding-debit" />
                  <span className="flex-1">Debit or prepaid card (no fee)</span>
                  <span className="tabular-nums font-medium">{formatMoney(p.debitTotalCents)}</span>
                </label>
              </fieldset>
              <div className="grid gap-2 sm:grid-cols-2">
                {(
                  [
                    ['firstName', 'Cardholder first name', 'cc-given-name'],
                    ['lastName', 'Cardholder last name', 'cc-family-name'],
                    ['address', 'Billing street address', 'street-address'],
                    ['city', 'City', 'address-level2'],
                    ['state', 'State', 'address-level1'],
                    ['zip', 'ZIP code', 'postal-code'],
                  ] as const
                ).map(([key, text, auto]) => (
                  <label key={key} className="block text-sm">
                    <span className="mb-1 block">{text}</span>
                    <input className={inputClass} autoComplete={auto} value={billing[key]} onChange={(e) => setBilling({ ...billing, [key]: e.target.value })} data-testid={`billing-${key}`} />
                  </label>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  ref={acceptButton}
                  type="button"
                  className="AcceptUI inline-flex min-h-11 items-center rounded-md border border-zinc-400 bg-white px-4 text-sm font-medium"
                  data-billingaddressoptions='{"show":false,"required":false}'
                  data-apiloginid={anet.apiLoginId}
                  data-clientkey={anet.clientKey}
                  data-acceptuiformbtntxt="Use this card"
                  data-acceptuiformheadertxt="Card details"
                  data-paymentoptions='{"showCreditCard":true,"showBankAccount":false}'
                  data-responsehandler="saiAcceptResponse"
                  data-testid="enter-card"
                >
                  {opaque ? 'Change card' : 'Enter card details'}
                </button>
                {cardLabel ? <span className="text-sm text-emerald-800" data-testid="card-ready">{`✓ ${cardLabel} ready`}</span> : null}
              </div>
              <p className="text-xs text-zinc-500">{`Card details are entered in Authorize.net's secure form and never reach our servers.${anet.sandbox ? ' Test mode: no real card is charged.' : ''}`}</p>
            </>
          )}
        </section>
      )}

      {error ? <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-900" data-testid="pay-error">{error}</p> : null}
      <div className="sticky bottom-0 -mx-1 bg-white/95 px-1 py-2 backdrop-blur">
        <button type="button" className={btn} style={{ backgroundColor: p.brandColor }} disabled={!ready} onClick={submit} data-testid="sign-and-pay-button">
          {busy ? 'Working…' : label}
        </button>
        {!ready && !busy ? <p className="mt-1 text-xs text-zinc-600" data-testid="still-needed">{p.sign && !signReady ? `Still needed: ${stillNeeded.join(' · ')}.` : p.mode === 'authorizenet' && !usingSaved ? 'Choose the type of card, enter the billing address and the card details.' : ''}</p> : null}
      </div>
    </div>
  );
}
