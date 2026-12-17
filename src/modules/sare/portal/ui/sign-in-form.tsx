'use client';

import { useActionState, useState, useTransition, type FormEvent } from 'react';
import type { ActionResult } from '@/ui/action-form';
import { codeSignInAction, demoSignInAction, passwordSignInAction, sendCodeAction } from '../actions';
import { ActionButton, Answer, Working } from './forms';
import { btn, Field, inputClass } from './kit';

type Step = 'email' | 'code' | 'password';

export function SignInForm() {
  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<ActionResult | null>(null);
  const [code, setCode] = useState('');
  const [codeState, sendCode, checkingCode] = useActionState(codeSignInAction, null);
  const [passwordState, sendPassword, checkingPassword] = useActionState(passwordSignInAction, null);
  const [sending, start] = useTransition();
  const pending = sending || checkingCode || checkingPassword;

  const askForCode = () =>
    start(async () => {
      const form = new FormData();
      form.set('email', email);
      const result = await sendCodeAction(null, form);
      setSent(result);
      if (result.ok) {
        setCode('');
        setStep('code');
      }
    });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    if (step === 'email') return askForCode();
    const form = new FormData(event.currentTarget);
    form.set('email', email);
    start(() => (step === 'code' ? sendCode(form) : sendPassword(form)));
  };

  const quiet = btn({ look: 'quiet', size: 'text' });
  return (
    <form onSubmit={submit} className="space-y-6" noValidate>
      {step === 'code' ? (
        <>
          <p className="text-[17px] text-r-ink-2">If <span className="font-medium break-all text-r-ink">{email}</span> is on a lease, a six-digit code is on its way to it.</p>
          <Field label="Code from the email" htmlFor="code">
            <input key="code" id="code" name="code" autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ''))} className={`${inputClass} h-14 font-r-head text-2xl font-semibold tracking-[0.2em] tabular-nums`} />
          </Field>
          <Answer result={codeState} />
        </>
      ) : (
        <Field label="Email" htmlFor="email" hint={step === 'email' ? 'The one on your lease.' : undefined}>
          <input id="email" name="email" type="email" autoFocus autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} />
        </Field>
      )}
      {step === 'password' ? (
        <Field label="Password" htmlFor="password"><input id="password" name="password" type="password" autoComplete="current-password" required className={inputClass} /></Field>
      ) : null}
      {step === 'email' && sent && !sent.ok ? <Answer result={sent} /> : null}
      {step === 'password' ? <Answer result={passwordState} /> : null}
      <button type="submit" disabled={pending} className={`${btn()} w-full`}>
        {pending ? <Working /> : null}
        {step === 'email' ? 'Email me a code' : 'Sign in'}
      </button>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        {step === 'code' ? <><button type="button" className={quiet} disabled={pending} onClick={askForCode}>Send a new code</button><button type="button" className={quiet} onClick={() => setStep('email')}>Use another email</button></> : null}
        {step === 'email' ? <button type="button" className={quiet} onClick={() => setStep('password')}>Use a password instead</button> : null}
        {step === 'password' ? <button type="button" className={quiet} onClick={() => setStep('email')}>Email me a code instead</button> : null}
      </div>
    </form>
  );
}

/** Test data on this computer only: who to look through the portal as. */
export function DemoPeople({ people }: { people: { email: string; name: string; note: string }[] }) {
  return (
    <ul className="divide-y divide-r-line border-y border-r-line">
      {people.map((p) => (
        <li key={p.email} className="flex items-center justify-between gap-4 py-3">
          <div className="min-w-0"><p className="text-[15px] font-medium">{p.name}</p><p className="text-sm text-r-ink-2">{p.note}</p></div>
          <ActionButton look="line" size="sm" action={demoSignInAction.bind(null, p.email)}>Open</ActionButton>
        </li>
      ))}
    </ul>
  );
}
