'use client';

/**
 * The receiving desk. Made for a stack of boxes: scan or type, look at the name, tap the size, next.
 * A handheld scanner types the number and presses Enter, so it works with no setup. After every
 * package the cursor is back in the box.
 */
import Link from 'next/link';
import { useRef, useState, useTransition, type FormEvent, type ReactNode } from 'react';
import { Badge } from '@/ui/badge';
import { Button, buttonClass } from '@/ui/button';
import { cn } from '@/ui/cn';
import { Field, inputClass } from '@/ui/layout';
import type { ActionResult } from '@/ui/action-form';
import type { ScanResult } from '../actions';
import type { PackageSize } from '../rules';
import type { DeskPackage, DeskResult } from '../services/desk';
import { CameraScan } from './camera-scan';

type FormCall = (previous: ActionResult | null, form: FormData) => Promise<ActionResult>;
type Props = {
  base: string;
  sizes: { key: PackageSize; label: string; help: string }[];
  carriers: string[];
  scan: (label: string) => Promise<ScanResult>;
  checkIn: (id: string, previous: ActionResult | null, form: FormData) => Promise<ActionResult>;
  hold: FormCall;
};

const formOf = (values: Record<string, string>): FormData => {
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) form.set(key, value);
  return form;
};

/** One tap on a size finishes the package. */
function SizeButtons({ sizes, paid, pending, onPick, question }: { sizes: Props['sizes']; paid: PackageSize | null; pending: boolean; onPick: (size: PackageSize) => void; question: string }) {
  return (
    <div role="group" aria-label={question}>
      <p className="mb-1 text-sm font-medium text-zinc-900">{question}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {sizes.map((s) => (
          <button key={s.key} type="button" disabled={pending} onClick={() => onPick(s.key)} className={cn('min-h-16 rounded-md border-2 p-2 text-left transition-colors disabled:opacity-50', s.key === paid ? 'border-zinc-900 bg-zinc-900 text-white hover:bg-zinc-700' : 'border-zinc-300 bg-white text-zinc-900 hover:border-zinc-900')}>
            <span className="block text-base font-semibold">{s.label}</span>
            <span className={cn('block text-xs', s.key === paid ? 'text-zinc-200' : 'text-zinc-600')}>{s.key === paid ? `Paid for · ${s.help}` : s.help}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

const Box = ({ children, tone = 'border-zinc-300' }: { children: ReactNode; tone?: string }) => <div data-testid="scan-result" className={cn('space-y-4 rounded-lg border-2 bg-white p-4', tone)}>{children}</div>;

function PickList({ packages, onPick, label }: { packages: DeskPackage[]; onPick: (p: DeskPackage) => void; label: string }) {
  const [filter, setFilter] = useState('');
  const typed = filter.trim().toLowerCase().split(/\s+/);
  const shown = packages.filter((p) => typed.every((word) => `${p.who} ${p.place} ${p.order} ${p.tracking ?? ''}`.toLowerCase().includes(word)));
  return (
    <div>
      {packages.length > 6 ? <input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Narrow by name, dorm or order" aria-label="Narrow the list" className={cn(inputClass, 'mb-2')} /> : null}
      <ul aria-label={label} className="max-h-96 divide-y divide-zinc-100 overflow-y-auto rounded-md border border-zinc-200">
        {shown.map((p) => (
          <li key={p.id}>
            <button type="button" onClick={() => onPick(p)} className="flex min-h-14 w-full flex-wrap items-center justify-between gap-2 p-3 text-left hover:bg-zinc-50">
              <span><span className="block font-semibold text-zinc-900">{p.who}</span><span className="block text-sm text-zinc-600">{p.place} · {p.order} · {p.paidLabel}</span></span>
              <span className="text-xs text-zinc-600">{p.tracking ?? 'No tracking number given'}</span>
            </button>
          </li>
        ))}
        {shown.length === 0 ? <li className="p-3 text-sm text-zinc-600">Nobody matches.</li> : null}
      </ul>
    </div>
  );
}

export function ScanDesk({ base, sizes, carriers, scan, checkIn, hold }: Props) {
  const [typed, setTyped] = useState('');
  const [result, setResult] = useState<DeskResult | null>(null);
  const [chosen, setChosen] = useState<DeskPackage | null>(null);
  const [holding, setHolding] = useState(false);
  const [shelf, setShelf] = useState('');
  const [name, setName] = useState('');
  const [carrier, setCarrier] = useState('');
  const [message, setMessage] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  const input = useRef<HTMLInputElement>(null);

  /** Counts scans and saves: a slow answer never replaces what was scanned after it. */
  const turn = useRef(0);

  const clearResult = () => {
    setResult(null);
    setChosen(null);
    setHolding(false);
    setName('');
    setCarrier('');
  };
  const clear = () => {
    setTyped('');
    clearResult();
    input.current?.focus();
  };

  const look = (label: string) => {
    if (!label.trim()) return;
    const mine = ++turn.current;
    setMessage(null);
    // The next scan then replaces this text instead of adding to it.
    input.current?.select();
    startTransition(async () => {
      const answer = await scan(label);
      if (mine !== turn.current) return;
      setChosen(answer.found?.kind === 'expected' && answer.found.packages.length === 1 ? answer.found.packages[0] : null);
      setHolding(false);
      setResult(answer.found ?? null);
      setCarrier(answer.found?.kind === 'unknown' ? (answer.found.carrier ?? '') : '');
      if (!answer.ok) setMessage(answer);
    });
  };

  /** Saves, and on success is ready for the next box. */
  const save = (call: () => Promise<ActionResult>) => {
    const mine = ++turn.current;
    setTyped('');
    input.current?.focus();
    startTransition(async () => {
      const answer = await call();
      setMessage(answer);
      if (answer.ok && mine === turn.current) clearResult();
    });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    look(typed);
  };

  const number = result && result.kind !== 'known' ? (result.number ? result.typed : '') : (result?.typed ?? '');
  const shelfField = <Field label="Shelf (optional)" htmlFor="desk-shelf"><input id="desk-shelf" value={shelf} maxLength={40} onChange={(e) => setShelf(e.target.value)} placeholder="Stays filled in for the next one" className={inputClass} /></Field>;

  return (
    <div className="space-y-4">
      <form onSubmit={submit} className="flex flex-wrap gap-2">
        <label htmlFor="desk-scan" className="sr-only">Tracking number, name or order number</label>
        <input ref={input} id="desk-scan" data-testid="scan-input" autoFocus autoComplete="off" autoCapitalize="characters" enterKeyHint="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Scan or type the tracking number, or a name" className={cn(inputClass, 'h-14 w-full text-lg sm:h-14 sm:text-lg')} />
        <Button type="submit" variant="primary" disabled={!typed.trim()} className="h-14 flex-1 text-base">{pending ? 'Looking…' : 'Find it'}</Button>
        <CameraScan disabled={pending} onCode={(code) => { setTyped(code); look(code); }} />
      </form>

      {message ? <p role={message.ok ? 'status' : 'alert'} data-testid="desk-message" className={cn('rounded-md border p-3 text-sm font-medium', message.ok ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-red-300 bg-red-50 text-red-900')}>{message.message}</p> : null}

      {chosen ? (
        <Box tone="border-emerald-500">
          <div>
            <p className="flex flex-wrap items-center gap-2 text-sm text-zinc-600">{chosen.order} {chosen.due === 'today' ? <Badge tone="green">Goes out today</Badge> : <Badge tone="blue">Goes out tomorrow</Badge>}{chosen.needsPlace ? <Badge tone="amber">Dorm or room missing</Badge> : null}</p>
            <p className="text-2xl font-semibold tracking-tight text-zinc-900">{chosen.who}</p>
            <p className="text-lg text-zinc-800">{chosen.place}</p>
            {chosen.together ? <p className="mt-1 text-sm text-zinc-700">{chosen.together} more here for the same door.</p> : null}
            {number && chosen.tracking && chosen.tracking.replace(/\W/g, '').toUpperCase() !== number.replace(/\W/g, '').toUpperCase() ? <p className="mt-1 text-sm text-amber-800">The order says {chosen.tracking}. The number you scanned replaces it.</p> : null}
          </div>
          {shelfField}
          <SizeButtons sizes={sizes} paid={chosen.paidSize} pending={pending} question="Tap its real size to check it in" onPick={(size) => save(() => checkIn(chosen.id, null, formOf({ actualSize: size, shelf, tracking: number })))} />
          <Button variant="ghost" onClick={clear}>Not this one</Button>
        </Box>
      ) : result?.kind === 'expected' ? (
        <Box><p className="font-semibold text-zinc-900">Which one is it?</p><PickList label="Matching orders" packages={result.packages} onPick={setChosen} /><Button variant="ghost" onClick={clear}>None of these</Button></Box>
      ) : result?.kind === 'known' ? (
        <Box tone="border-amber-400">
          <p className="text-base text-zinc-900"><strong>{result.who}</strong>: this package was already recorded. {result.status}.</p>
          <div className="flex flex-wrap gap-2"><Link href={`${base}/packages/${result.id}`} className={buttonClass({ variant: 'secondary' })}>Open it</Link>{result.canHold ? <Button variant="secondary" onClick={() => { setResult({ kind: 'unknown', typed: result.typed, number: result.typed, carrier: null, waiting: [] }); setHolding(true); }}>Hold it on the shelf</Button> : null}<Button variant="ghost" onClick={clear}>Next package</Button></div>
        </Box>
      ) : result?.kind === 'unknown' ? (
        <Box tone="border-amber-400">
          <div><p className="text-lg font-semibold text-zinc-900">No order found</p><p className="text-sm text-zinc-700">The customer may order later today, or typed another number.</p></div>
          {holding || result.waiting.length === 0 ? (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Name on the label" htmlFor="desk-name"><input id="desk-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} className={inputClass} /></Field>
                <Field label="Carrier" htmlFor="desk-carrier"><select id="desk-carrier" value={carrier} onChange={(e) => setCarrier(e.target.value)} className={inputClass}><option value="">Not sure</option>{carriers.map((c) => <option key={c}>{c}</option>)}</select></Field>
                {shelfField}
              </div>
              <SizeButtons sizes={sizes} paid={null} pending={pending} question="Tap its size to hold it" onPick={(size) => save(() => hold(null, formOf({ actualSize: size, shelf, tracking: number, recipient: name, carrier })))} />
            </div>
          ) : (
            <>
              <Button variant="primary" className="h-12 w-full text-base sm:w-auto" onClick={() => setHolding(true)}>Hold it until we know</Button>
              <div><p className="mb-1 text-sm font-medium text-zinc-900">Or is it one of these orders?</p><PickList label="Orders waiting for a package" packages={result.waiting} onPick={setChosen} /></div>
            </>
          )}
          <Button variant="ghost" onClick={clear}>Cancel</Button>
        </Box>
      ) : null}
    </div>
  );
}
