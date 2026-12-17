'use client';

/**
 * The customer's form, in two separate steps (managers, Dec 2026: older customers needed walking
 * through one combined step): PLEASE SIGN, and once signed, PLEASE PAY the deposit. Signing on a
 * NY move is one tick box (Terms & Conditions and signing electronically) and the typed name
 * (SIGN-1); an interstate move keeps the consent box, the initials and the typed name. Also pays an invoice (a new card, or the card on file).
 *
 * The card is typed into Authorize.net's own hosted form (Accept.js "AcceptUI": a frame served by
 * Authorize.net). The number and security code go from the customer's browser straight to
 * Authorize.net and never touch this page's code or our server: we get a one-time token back.
 *
 * Authorize.net does not tell us whether a card is credit or debit, so the customer says which (kept
 * for the records). There is no card fee (FEE-0): the exact total is on the button.
 */
import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { formatMoney } from '@/ui/format';
import { inputClass } from '@/ui/layout';
import { payLinkAction, signAndPayLinkAction, type LinkCardInput, type LinkPayResult } from '../actions';

export type SignPart = {
  /** 'single': NY move, one tick box and the typed name. 'initials': interstate, initials on each clause. */
  flow: 'single' | 'initials';
  consentText: string;
  /** The tick box's words (recorded with the signature). */
  consentLabel: string;
  /** The Terms & Conditions link (Settings), opened in a new tab from the tick box. */
  termsUrl: string;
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
  /** What is paid by card: the same for credit and debit (no card fee, FEE-0). */
  debitTotalCents: number;
  creditTotalCents: number;
  feeLabel: string | null;
  billing: { firstName: string; lastName: string; address: string; city: string; state: string; zip: string };
  savedCard: { label: string; totalCents: number } | null;
  brandColor: string;
  /** A staff preview from the console: everything shows, nothing can be signed or paid. */
  preview?: boolean;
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

const TERMS_WORDS = 'Terms & Conditions';

/** The tick box's words, with "Terms & Conditions" as a link to the moving contract (new tab). */
function ConsentLabel({ label, termsUrl }: { label: string; termsUrl: string }) {
  const at = label.indexOf(TERMS_WORDS);
  if (at < 0) return <span>{label}</span>;
  return (
    <span>
      {label.slice(0, at)}
      <a href={termsUrl} target="_blank" rel="noopener noreferrer" className="py-2 font-semibold underline" data-testid="terms-link">
        {TERMS_WORDS}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
      {label.slice(at + TERMS_WORDS.length)}
    </span>
  );
}

const btn = 'inline-flex min-h-16 w-full items-center justify-center rounded-md px-8 py-3 text-2xl font-extrabold tracking-wide text-on-accent uppercase disabled:opacity-50 aria-disabled:opacity-50 sm:w-auto';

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

  // Signing is its own step: the card is asked for only once the estimate is signed.
  const signOnly = p.sign !== null;
  const usingSaved = p.kind === 'invoice' && cardChoice === 'saved' && p.savedCard !== null;
  const total = usingSaved ? p.savedCard!.totalCents : p.mode === 'mock' ? p.creditTotalCents : funding === 'credit' ? p.creditTotalCents : funding === 'debit' ? p.debitTotalCents : null;
  // Only interstate moves have boxes for initials (SIGN-1).
  const toInitial = p.sign && p.sign.flow === 'initials' ? p.sign.clauses : [];
  const signReady = !p.sign || (consent && toInitial.every((c) => (initials[c.key] ?? '').trim()) && name.trim().length >= 2);
  const cardReady =
    p.mode === 'off' ||
    usingSaved ||
    p.mode === 'mock' ||
    (opaque !== null && funding !== '' && billing.firstName.trim() && billing.lastName.trim() && billing.address.trim() && billing.zip.trim());
  const ready = signReady && (signOnly || cardReady) && attemptKey && !busy;
  // What is still missing before the button works (shown as a progress line, and under the button).
  const initialled = toInitial.filter((c) => (initials[c.key] ?? '').trim());
  const stillNeeded = p.sign
    ? [
        ...(consent ? [] : [p.sign.flow === 'single' ? 'tick the box' : 'agree to sign electronically']),
        ...toInitial.filter((c) => !(initials[c.key] ?? '').trim()).map((c) => `initials: ${c.title}`),
        ...(name.trim().length >= 2 ? [] : ['your typed name']),
      ]
    : [];

  // The terms clause carries its version for the signed record; "No T&C PDF on file" is for the office, not the customer.
  const shortTitle = (title: string) => title.replace(/ \(version: .*\)$/, '');
  const shownTitle = (title: string) => title.replace(/ \(version: No T&C PDF on file.*\)$/, '');
  const stillNeededShort = stillNeeded.length <= 1 ? stillNeeded.join('') : `${stillNeeded[0]}, and ${stillNeeded.length - 1} more`;

  // A press on the button before everything is filled in goes to the first thing still missing.
  function focusMissing() {
    if (!p.sign) return;
    const missing = toInitial.find((c) => !(initials[c.key] ?? '').trim());
    const target = !consent ? `${id}-consent` : missing ? `${id}-${missing.key}` : name.trim().length < 2 ? `${id}-name` : null;
    if (target) document.getElementById(target)?.focus();
  }

  const label = useMemo(() => {
    const amount = total !== null && p.mode !== 'off' ? ` ${formatMoney(total)}` : '';
    if (signOnly) return 'Sign';
    return p.kind === 'deposit' ? `Pay deposit${amount}` : `Pay${amount}`;
  }, [signOnly, p.kind, p.mode, total]);

  async function submit() {
    if (busy || p.preview) return;
    if (!ready) {
      focusMissing();
      return;
    }
    setBusy(true);
    setError('');
    const card: LinkCardInput | null =
      signOnly || p.mode === 'off'
        ? null
        : usingSaved
          ? { kind: 'saved', attemptKey, expectedTotalCents: total ?? 0 }
          : p.mode === 'mock'
            ? { kind: 'mock', cardToken: mockCard, attemptKey }
            : { kind: 'authorizenet', opaque: opaque!, funding, billing, attemptKey, expectedTotalCents: total ?? 0 };
    let result: LinkPayResult;
    try {
      result = p.sign ? await signAndPayLinkAction(p.token, { consent, initials: p.sign.flow === 'single' ? {} : initials, signatureName: name, card }) : await payLinkAction(p.token, card!);
    } catch {
      result = { ok: false, message: 'The connection was lost. Reload the page: if the payment went through, it will show there.' };
    }
    setBusy(false);
    if (signOnly && result.ok) {
      // Signed: the page reloads with step 2, PLEASE PAY.
      router.refresh();
      return;
    }
    if (result.ok && result.status === 'succeeded') {
      setDone(result.message);
      router.refresh();
      // The receipt and the booking outcome are at the top of the page: show them.
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    // A refused card: the token is used up, and the next try is a new attempt.
    setOpaque(null);
    setCardLabel('');
    setAttemptKey(crypto.randomUUID());
    setError(/declined/i.test(result.message) ? `${result.message} Nothing was charged. Check the card details, or try another card.` : result.message);
    if (result.ok) router.refresh();
  }

  // Interstate: the consent box as before, above the initials. NY: the one tick box, after the sections, right above the name.
  const consentBox = !p.sign ? null : p.sign.flow === 'single' ? (
    <label className="flex min-h-11 items-start gap-3 rounded-md border-2 border-zinc-300 p-3 text-xl" htmlFor={`${id}-consent`}>
      <input id={`${id}-consent`} type="checkbox" className="mt-0.5 size-7 shrink-0" checked={consent} onChange={(e) => setConsent(e.target.checked)} data-testid="esign-consent" />
      <ConsentLabel label={p.sign.consentLabel} termsUrl={p.sign.termsUrl} />
    </label>
  ) : (
    <label className="flex min-h-11 items-start gap-3 text-xl" htmlFor={`${id}-consent`}>
      <input id={`${id}-consent`} type="checkbox" className="mt-0.5 size-6 shrink-0" checked={consent} onChange={(e) => setConsent(e.target.checked)} data-testid="esign-consent" />
      <span>{p.sign.consentLabel}</span>
    </label>
  );

  if (done)
    return (
      <p role="status" className="rounded-md bg-emerald-50 p-3 text-xl font-medium text-emerald-900" data-testid="pay-done">
        {done}
      </p>
    );

  return (
    <div className="space-y-5" data-testid="sign-and-pay">
      {p.sign ? (
        <section className="space-y-4" aria-label="Sign">
          {p.sign.flow === 'initials' ? (
          <div className="rounded-md bg-zinc-50 p-3 ring-1 ring-zinc-200 ring-inset" data-testid="sign-progress" aria-live="polite">
            <p className="text-xl font-semibold text-zinc-900">{`Initials: ${initialled.length} of ${p.sign.clauses.length} done`}</p>
            <ol className="mt-2 flex flex-wrap gap-1.5 text-lg">
              {p.sign.clauses.map((c) => {
                const done = Boolean((initials[c.key] ?? '').trim());
                return (
                  <li key={c.key}>
                    <a href={`#${id}-${c.key}`} className={`inline-flex min-h-8 items-center gap-1 rounded-full px-2.5 font-medium ring-1 ring-inset ${done ? 'bg-emerald-100 text-emerald-900 ring-emerald-300' : 'bg-white text-zinc-800 ring-zinc-300'}`}>
                      <span aria-hidden>{done ? '✓' : '○'}</span>
                      {shortTitle(c.title)}
                      <span className="sr-only">{done ? ' (done)' : ' (still needed)'}</span>
                    </a>
                  </li>
                );
              })}
            </ol>
          </div>
          ) : null}
          <details className="rounded-md border border-zinc-200 p-3 text-xl">
            <summary className="min-h-11 cursor-pointer font-medium sm:min-h-0">About signing electronically (please read)</summary>
            <p className="mt-2 whitespace-pre-wrap text-zinc-700">{p.sign.consentText}</p>
          </details>
          {p.sign.flow === 'initials' ? consentBox : null}
          {p.sign.clauses.map((c) => (
            <div key={c.key} className={`scroll-mt-24 rounded-md border p-3 text-xl ${(initials[c.key] ?? '').trim() ? 'border-emerald-300' : 'border-zinc-200'}`}>
              <p className="font-medium">{shownTitle(c.title)}</p>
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
              {p.sign!.flow === 'single' ? null : (
              <label className="mt-2 flex flex-wrap items-center gap-2" htmlFor={`${id}-${c.key}`}>
                <span className="text-zinc-700">I have read this section. My initials:</span>
                <input
                  id={`${id}-${c.key}`}
                  data-testid={`initials-${c.key}`}
                  aria-label={`Your initials: ${shortTitle(c.title)}`}
                  autoComplete="off"
                  maxLength={6}
                  className={`${inputClass} max-w-28 !text-xl`}
                  value={initials[c.key] ?? ''}
                  onChange={(e) => setInitials({ ...initials, [c.key]: e.target.value })}
                />
              </label>
              )}
            </div>
          ))}
          {p.sign.flow === 'single' ? consentBox : null}
          <div className="space-y-2 text-xl">
            <p className="text-zinc-700">{p.sign.intent}</p>
            <label className="block" htmlFor={`${id}-name`}>
              <span className="mb-1 block font-medium">Type your full name to sign</span>
              <input id={`${id}-name`} data-testid="signature-name" autoComplete="name" className={`${inputClass} font-serif !text-2xl italic`} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <p className="text-lg text-zinc-500">We record the time you sign, your IP address and your browser, with a fingerprint of exactly what you signed.</p>
          </div>
        </section>
      ) : null}

      {signOnly ? null : p.mode === 'off' ? (
        <p className="text-xl text-zinc-700">Online card payment isn&apos;t available yet. We&apos;ll arrange payment with you directly.</p>
      ) : (
        <section className="space-y-3" aria-label="Payment">
          {p.savedCard && p.kind === 'invoice' ? (
            <fieldset className="space-y-2 text-xl">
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

          {/* Hidden, not removed, while the saved card is chosen: Authorize.net's script binds to its
              button once, when it loads, so a button added later would do nothing. */}
          <div className="space-y-3" hidden={usingSaved}>
          {p.mode === 'mock' ? (
            <div className="text-xl">
              <label className="mb-1 block font-medium" htmlFor={`${id}-mock`}>Card (test mode)</label>
              <select id={`${id}-mock`} className={`${inputClass} !text-xl`} value={mockCard} onChange={(e) => setMockCard(e.target.value)} data-testid="mock-card" aria-describedby={`${id}-mock-hint`}>
                <option value="">Test card ending 4242 (approved)</option>
                <option value="mock_declined">Test card that is declined</option>
              </select>
              <span id={`${id}-mock-hint`} className="mt-1 block text-lg text-zinc-600">{`No real card is charged. Total ${formatMoney(p.creditTotalCents)}.`}</span>
            </div>
          ) : !anet ? (
            <p className="text-xl text-red-800">The card form could not be loaded right now. Please reload the page in a minute, or reply to our email.</p>
          ) : (
            <>
              <fieldset className="space-y-2 text-xl">
                <legend className="mb-1 font-medium">Type of card</legend>
                <label className="flex min-h-11 items-center gap-3 rounded-md border border-zinc-200 px-3">
                  <input type="radio" name={`${id}-funding`} className="size-5" checked={funding === 'credit'} onChange={() => setFunding('credit')} data-testid="funding-credit" />
                  <span className="flex-1">{`Credit card${p.feeLabel ? ` (${p.feeLabel})` : ''}`}</span>
                  <span className="tabular-nums font-medium">{formatMoney(p.creditTotalCents)}</span>
                </label>
                <label className="flex min-h-11 items-center gap-3 rounded-md border border-zinc-200 px-3">
                  <input type="radio" name={`${id}-funding`} className="size-5" checked={funding === 'debit'} onChange={() => setFunding('debit')} data-testid="funding-debit" />
                  <span className="flex-1">Debit or prepaid card</span>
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
                  <label key={key} className="block text-xl">
                    <span className="mb-1 block">{text}</span>
                    <input className={`${inputClass} !text-xl`} autoComplete={auto} value={billing[key]} onChange={(e) => setBilling({ ...billing, [key]: e.target.value })} data-testid={`billing-${key}`} />
                  </label>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  ref={acceptButton}
                  type="button"
                  className="AcceptUI inline-flex min-h-11 items-center rounded-md border border-zinc-400 bg-white px-4 text-xl font-medium"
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
                {cardLabel ? <span className="text-xl text-emerald-800" data-testid="card-ready">{`✓ ${cardLabel} ready`}</span> : null}
              </div>
              <p className="text-lg text-zinc-500">{`Card details are entered in Authorize.net's secure form and never reach our servers.${anet.sandbox ? ' Test mode: no real card is charged.' : ''}`}</p>
            </>
          )}
          </div>
        </section>
      )}

      {error ? <p role="alert" className="rounded-md bg-red-50 p-3 text-xl text-red-900" data-testid="pay-error">{error}</p> : null}
      <div className="sticky bottom-0 -mx-1 bg-white/95 px-1 py-2 backdrop-blur">
        {/* aria-disabled, not disabled: the button stays reachable by keyboard and screen readers, and a press goes to what is missing. */}
        <button type="button" className={btn} style={{ backgroundColor: p.brandColor }} aria-disabled={!ready || p.preview} disabled={busy || p.preview} onClick={submit} data-testid="sign-and-pay-button" aria-describedby={!ready && !busy ? `${id}-still-needed` : undefined}>
          {busy ? 'Working…' : label}
        </button>
        {p.preview ? <p className="mt-1 text-lg text-sky-800" data-testid="preview-note">Preview: the customer presses this button.</p> : null}
        {!ready && !busy && !p.preview ? <p id={`${id}-still-needed`} className="mt-1 text-lg text-zinc-700" data-testid="still-needed">{signOnly ? `Still needed: ${stillNeededShort}.` : p.mode === 'authorizenet' && !usingSaved ? 'Choose the type of card, enter the billing address and the card details.' : ''}</p> : null}
      </div>
    </div>
  );
}
