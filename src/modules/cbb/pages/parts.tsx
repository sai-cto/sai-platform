/** Pieces every page of the beds app shares. */
import type { ReactNode } from 'react';
import { ActionForm, type ActionResult } from '@/ui/action-form';
import { Badge, type BadgeTone } from '@/ui/badge';
import { cn } from '@/ui/cn';
import { formatClock, formatWeekday } from '@/ui/format';
import { Field, inputClass } from '@/ui/layout';
import { DialogButton } from '../../_shared/kit/dialog-button';
import { Select } from '../../_shared/kit/kit';
import { dayDistance } from '../../_shared/shop/days';
import type { Bed, Visit } from '../board';
import { sizeShort, visitNoun } from '../rules';

export type Bind = readonly [slug: string, mode: string];

/** "Mews Hall 312", or what is still missing. */
export function placeOf(bed: Bed): string {
  const { building, room } = bed.rental;
  if (!building) return 'No campus address yet';
  return room ? `${building} ${room}` : `${building}, room missing`;
}

/** What the buyer typed as the address, for when it could not be read for certain. */
export function orderAddress(shipTo: { address1: string | null; address2: string | null; company: string | null; city: string | null; province: string | null } | null): string | null {
  if (!shipTo) return null;
  return [shipTo.company, shipTo.address1, shipTo.address2, [shipTo.city, shipTo.province].filter(Boolean).join(' ')].filter(Boolean).join(', ') || null;
}

export const windowOf = (visit: Visit): string => (visit.windowStart ? `${formatClock(visit.windowStart)}${visit.windowEnd ? `–${formatClock(visit.windowEnd)}` : ''}` : 'Any time');
export const whenOf = (visit: Visit, today: string): string => `${formatWeekday(visit.day)}, ${visit.windowStart ? windowOf(visit) : 'any time'} (${dayDistance(visit.day, today)})`;

export const bedName = (bed: Bed): string => bed.rental.studentName ?? `Order #${bed.rental.orderNumber}`;
export const bedLine = (bed: Bed): string => [sizeShort(bed.rental.size), bed.rental.sheets ? 'with sheets' : bed.rental.sheets === false ? 'no sheets' : null, bed.term?.label].filter(Boolean).join(' · ');

/** One badge that says where the bed is; a second one only when something is wrong. */
export function BedBadges({ bed, today }: { bed: Bed; today: string }) {
  const main: [BadgeTone, string] =
    bed.group === 'canceled' ? ['neutral', 'Cancelled']
    : bed.group === 'returned' ? ['neutral', 'Picked up']
    : bed.likelyDelivered ? ['amber', 'Delivery not recorded']
    : bed.visit ? [bed.late ? 'red' : 'blue', `${visitNoun(bed.visit.kind)} ${formatWeekday(bed.visit.day)}`]
    : bed.group === 'with_student' ? [bed.toSchedule ? 'amber' : 'green', bed.toSchedule ? 'Plan the pickup' : 'With the student']
    : ['amber', 'To schedule'];
  const alert = bed.refundedButOut ? 'Refunded, still out' : bed.overdue ? 'Pickup overdue' : bed.late && bed.visit ? `Was ${dayDistance(bed.visit.day, today)}` : bed.needsAddress ? 'Address needed' : bed.outOfUse ? 'Out of use' : null;
  return (
    <>
      <Badge tone={main[0]}>{main[1]}</Badge>
      {alert ? <Badge tone="red">{alert}</Badge> : null}
      {bed.risk === 'high' && bed.group === 'to_deliver' && !bed.likelyDelivered ? <Badge tone="red">Fraud warning</Badge> : null}
    </>
  );
}

/** Day, time window and crew: the same fields wherever a visit is planned. */
export function PlanFields({ id, team, today, visit }: { id: string; team: string[]; today: string; visit?: Visit | null }) {
  return (
    <>
      <Field label="Day" htmlFor={`${id}-day`}><input id={`${id}-day`} type="date" name="day" required min={today} defaultValue={visit?.day} className={inputClass} /></Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="From (optional)" htmlFor={`${id}-from`}><input id={`${id}-from`} type="time" name="windowStart" defaultValue={visit?.windowStart ?? ''} className={inputClass} /></Field>
        <Field label="Until" htmlFor={`${id}-to`}><input id={`${id}-to`} type="time" name="windowEnd" defaultValue={visit?.windowEnd ?? ''} className={inputClass} /></Field>
      </div>
      <Field label="Who goes (optional)" htmlFor={`${id}-crew`}>
        <Select id={`${id}-crew`} name="crew" defaultValue={visit?.crew ?? ''}>
          <option value="">Not decided</option>
          {[...new Set([...team, ...(visit?.crew ? [visit.crew] : [])])].map((name) => <option key={name}>{name}</option>)}
        </Select>
      </Field>
    </>
  );
}

export function FormDialog({ label, title, description, testId, variant, submitLabel, action, children }: { label: string; title: string; description?: string; testId: string; variant?: 'primary' | 'secondary' | 'ghost'; submitLabel: string; action: (previous: ActionResult | null, form: FormData) => Promise<ActionResult>; children: ReactNode }) {
  return (
    <DialogButton label={label} title={title} description={description} testId={testId} variant={variant ?? 'secondary'}>
      <ActionForm action={action} submitLabel={submitLabel}>
        <div className="space-y-3">{children}</div>
      </ActionForm>
    </DialogButton>
  );
}

export const TextArea = ({ className, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea rows={2} className={cn(inputClass, 'h-auto py-2 sm:h-auto', className)} {...props} />;
