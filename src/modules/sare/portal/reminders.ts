/** Rent reminders, sent by the daily scheduled run: before the 1st, and once when rent is late. */
import { and, isNull } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { formatDay, formatMoney } from '@/ui/format';
import { monthOf, nextMonth } from '../billing-rules';
import { addDays, dayInZone, daysBetween } from '../rules';
import { loadSettings } from '../settings';
import { runHere } from '../switchover';
import { residentForEmail } from './access';
import { autopaysOn } from './autopay';
import { nextRun } from './autopay-days';
import { loadBalance } from './balance';
import { notify } from './notices';
import { sarePortalAccounts } from './schema';

export async function sendRentRemindersInScope(s: Scope, now: Date): Promise<string> {
  const settings = await loadSettings(s.ctx);
  if (!settings.residentPortal || settings.rentReminderDays === 0) return 'reminders off';
  const day = dayInZone(now);
  const first = `${nextMonth(monthOf(day))}-01`;
  const beforeRent = daysBetween(day, first) <= settings.rentReminderDays;
  // The last grace day: the fee comes tomorrow.
  const lastChance = Number(day.slice(8)) === 1 + settings.lateFeeGraceDays;
  if (!beforeRent && !lastChance) return 'no reminders today';
  const accounts = await s.db.select().from(sarePortalAccounts).where(and(s.where(sarePortalAccounts), isNull(sarePortalAccounts.disabledAt)));
  let sent = 0;
  for (const account of accounts) {
    const found = await residentForEmail(s, account.email);
    for (const lease of found?.leases.filter((l) => l.role === 'resident' && l.status !== 'past' && runHere(l)) ?? []) {
      const balance = await loadBalance(s, lease, settings, day);
      const autopay = (await autopaysOn(s, [lease.id])).find((a) => a.status === 'active');
      if (beforeRent) {
        const coming = balance.upcoming.filter((u) => u.day === first).reduce((a, u) => a + u.amountCents, 0);
        const due = Math.max(0, balance.dueCents + coming - Math.max(0, balance.creditCents + balance.pendingCents - balance.owedCents));
        if (coming <= 0 || due <= 0) continue;
        sent += await notify(s, {
          personIds: [lease.personId], kind: 'rent', path: autopay ? 'payments/autopay' : 'payments/pay', dedupeKey: `rent-due:${first}:${lease.id}`,
          title: `Rent of ${formatMoney(due)} is due ${formatDay(first)}`,
          body: autopay ? `Autopay will pay it on ${formatDay(nextRun(autopay, addDays(day, 1)))}. There is nothing you need to do.` : 'You can pay it now, or set up autopay and never think about it again.',
        });
      } else if (balance.dueCents > 0 && !autopay) {
        sent += await notify(s, {
          personIds: [lease.personId], kind: 'rent', path: 'payments/pay', dedupeKey: `rent-late:${monthOf(day)}:${lease.id}`,
          title: `${formatMoney(balance.dueCents)} is still open`, body: 'Today is the last day to pay before it counts as late. If you’ve already paid by check, thank you; it may not be recorded yet.',
        });
      }
    }
  }
  return `reminders sent ${sent}`;
}
