'use client';

import { useState } from 'react';
import { saveAutopayAction } from '../actions';
import { PortalForm } from './forms';
import { Choice, Choices, inputClass } from './kit';

type Props = { leaseId: string; methods: { id: string; name: string; sub: string }[]; days: { day: number; label: string; first: string }[]; current: { methodId: string; day: number; max: string } | null };

export function AutopayForm({ leaseId, methods, days, current }: Props) {
  const [limited, setLimited] = useState(Boolean(current?.max));
  const [day, setDay] = useState(current?.day ?? days[0].day);
  const [methodId, setMethodId] = useState(methods.some((m) => m.id === current?.methodId) ? current!.methodId : methods[0].id);
  const chosen = days.find((d) => d.day === day)!;
  const method = methods.find((m) => m.id === methodId)!;
  return (
    <PortalForm action={saveAutopayAction} submit={current ? 'Save autopay' : 'Turn on autopay'} keep className="max-w-xl space-y-10">
      <input type="hidden" name="leaseId" value={leaseId} />
      <Choices legend="Pay from">
        <div className="space-y-2.5">{methods.map((m) => <Choice key={m.id} name="methodId" value={m.id} checked={m.id === methodId} onChange={() => setMethodId(m.id)} title={m.name} sub={m.sub} />)}</div>
      </Choices>
      <Choices legend="On this day each month" hint="Rent is due on the 1st and late after the 5th.">
        <div className="grid grid-cols-5 gap-2">
          {days.map((d) => (
            <label key={d.day} className="flex h-12 cursor-pointer items-center justify-center rounded-[10px] border border-r-line-2 text-[15px] font-medium transition-colors duration-150 hover:border-r-ink-3 has-checked:border-r-ink has-checked:bg-r-ink has-checked:text-r-paper has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-r-ink">
              <input type="radio" name="day" value={d.day} checked={d.day === day} onChange={() => setDay(d.day)} className="sr-only" />
              {d.label}
            </label>
          ))}
        </div>
      </Choices>
      <div className="space-y-2.5">
        <Choice type="checkbox" name="limit" value="yes" checked={limited} onChange={(e) => setLimited(e.target.checked)} title="Never take more than a set amount" sub="If more is due, we pay up to your limit and tell you the rest" />
        {limited ? (
          <div className="relative">
            <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-r-ink-2" aria-hidden="true">$</span>
            <input name="max" inputMode="decimal" aria-label="Most to take each month, in dollars" placeholder="2,000.00" defaultValue={current?.max} className={`${inputClass} pl-8 tabular-nums`} />
          </div>
        ) : null}
      </div>
      <p className="rounded-xl bg-r-wash p-4 text-[15px] text-r-ink-2">
        The first payment is on <span className="font-semibold text-r-ink">{chosen.first}</span>. By turning this on you allow Student Agencies Properties, Inc. to take what is due on your balance from {method.name} on the {chosen.label} of each month, until you turn it off here. You can turn it off any time before a payment starts.
      </p>
    </PortalForm>
  );
}
