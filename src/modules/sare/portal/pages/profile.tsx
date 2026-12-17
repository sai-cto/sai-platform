/** Profile: contact details, emergency contacts, emails, sign-in and the lease in short. */
import { ThemeToggle } from '@/ui/theme-toggle';
import { formatPhone } from '@/ui/format';
import { mainLease, payableLeases } from '../access';
import { removeContactAction, saveContactAction, saveEmailChoicesAction, setPasswordAction, signOutAction, signOutElsewhereAction, updatePhoneAction } from '../actions';
import { listSessions, PASSWORD_MIN } from '../auth';
import { paymentsOpen } from '../config';
import { methodName } from '../payments';
import { listMethods } from '../methods';
import { listContacts } from '../profile';
import { openPortal, requireResident } from '../session';
import { ActionButton, PortalForm } from '../ui/forms';
import { btn, Choice, Fact, Field, inputClass, LinkButton, MoreLink, Nothing, PageHead, Rows, Section, when } from '../ui/kit';
import { LeaseFacts } from './home';

type Contact = Awaited<ReturnType<typeof listContacts>>[number];

function ContactFields({ contact, id }: { contact?: Contact; id: string }) {
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <Field label="Name" htmlFor={`${id}-name`}><input id={`${id}-name`} name="name" required maxLength={120} defaultValue={contact?.name} autoComplete="off" className={inputClass} /></Field>
      <Field label="Who they are to you" htmlFor={`${id}-rel`}><input id={`${id}-rel`} name="relationship" required maxLength={60} defaultValue={contact?.relationship} placeholder="Mother" autoComplete="off" className={inputClass} /></Field>
      <Field label="Phone" htmlFor={`${id}-phone`}><input id={`${id}-phone`} name="phone" type="tel" required maxLength={40} defaultValue={contact?.phone} autoComplete="off" className={inputClass} /></Field>
      <Field label="Email (optional)" htmlFor={`${id}-email`}><input id={`${id}-email`} name="email" type="email" maxLength={200} defaultValue={contact?.email ?? ''} autoComplete="off" className={inputClass} /></Field>
    </div>
  );
}

const SUMMARY = 'inline-flex min-h-11 cursor-pointer list-none items-center text-sm font-semibold underline decoration-r-line-2 underline-offset-4 hover:decoration-r-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-r-ink';

export async function ProfilePage() {
  const { resident: r, sessionId } = await requireResident();
  const portal = (await openPortal())!;
  const pays = payableLeases(r).length > 0 && paymentsOpen(r.ctx.environment, portal.settings);
  const [contacts, sessions, methods] = await Promise.all([listContacts(r), listSessions(r), pays ? listMethods(r) : []]);
  const { account } = r;
  return (
    <>
      <PageHead title={r.name}><form action={signOutAction}><button type="submit" className={btn({ look: 'line', size: 'sm' })}>Sign out</button></form></PageHead>
      <div className="grid gap-x-14 gap-y-14 lg:grid-cols-[1.35fr_1fr]">
        <div className="min-w-0 space-y-14">
          <Section title="Contact details">
            <div className="space-y-6 pt-6">
              <div>
                <p className="text-[15px] font-medium">Email</p>
                <p className="mt-1 text-[15px] break-all text-r-ink-2">{account.email}</p>
                <p className="mt-1 text-sm text-r-ink-2">You sign in with this. <LinkButton look="quiet" size="text" href="/resident/messages/new">Ask the office</LinkButton> to change it.</p>
              </div>
              <PortalForm action={updatePhoneAction} submit="Save" look="line" size="sm" keep className="space-y-4">
                <Field label="Phone" htmlFor="phone"><input id="phone" name="phone" type="tel" autoComplete="tel" required maxLength={40} defaultValue={r.person.phone ?? ''} className={`${inputClass} sm:max-w-xs`} /></Field>
              </PortalForm>
            </div>
          </Section>

          <Section title="Emergency contacts" id="contacts">
            {contacts.length ? (
              <Rows>
                {contacts.map((c) => (
                  <li key={c.id} className="py-4">
                    <div className="flex items-start justify-between gap-6">
                      <div className="min-w-0"><p className="text-[15px] font-medium">{c.name}</p><p className="text-sm break-words text-r-ink-2">{c.relationship}, {formatPhone(c.phone)}{c.email ? `, ${c.email}` : ''}</p></div>
                      <ActionButton action={removeContactAction.bind(null, c.id)} ask={{ title: `Remove ${c.name}?`, body: 'We won’t call them in an emergency any more.', yes: 'Remove' }}>Remove</ActionButton>
                    </div>
                    <details className="mt-1"><summary className={SUMMARY}>Change</summary><PortalForm action={saveContactAction.bind(null, c.id)} submit="Save" size="sm" look="line" keep className="pt-4"><ContactFields contact={c} id={c.id} /></PortalForm></details>
                  </li>
                ))}
              </Rows>
            ) : (
              <Nothing title="Nobody yet">Who should we call if something happens to you or your apartment?</Nothing>
            )}
            <details className="border-t border-r-line pt-3" open={contacts.length === 0}>
              <summary className={SUMMARY}>Add a contact</summary>
              <PortalForm action={saveContactAction.bind(null, null)} submit="Add contact" size="sm" className="pt-4"><ContactFields id="new" /></PortalForm>
            </details>
          </Section>

          <Section title="Emails from us">
            <PortalForm action={saveEmailChoicesAction} submit="Save" look="line" size="sm" keep className="space-y-5 pt-6">
              <div className="space-y-2.5">
                <Choice type="checkbox" name="emailRent" defaultChecked={account.emailRent} title="Rent and payments" sub="Reminders, receipts and payments that fail" />
                <Choice type="checkbox" name="emailMaintenance" defaultChecked={account.emailMaintenance} title="Repairs" sub="When your request moves along" />
                <Choice type="checkbox" name="emailMessages" defaultChecked={account.emailMessages} title="Messages from the office" />
                <Choice type="checkbox" name="emailAnnouncements" defaultChecked={account.emailAnnouncements} title="Building news and documents" />
              </div>
              <p className="text-sm text-r-ink-2">Everything is always in the portal too. We still email you about your lease and your sign-in.</p>
            </PortalForm>
          </Section>

          <Section title="Password" id="security">
            <p className="pt-5 text-[15px] text-r-ink-2">{account.passwordHash ? 'You can sign in with your password or an emailed code.' : 'You sign in with an emailed code. Add a password if you’d rather type that.'}</p>
            <details className="mt-2">
              <summary className={SUMMARY}>{account.passwordHash ? 'Change password' : 'Add a password'}</summary>
              <PortalForm action={setPasswordAction} submit="Save password" size="sm" className="max-w-sm space-y-5 pt-4">
                <input type="text" name="username" autoComplete="username" defaultValue={account.email} hidden readOnly />
                {account.passwordHash ? <Field label="Current password" htmlFor="current"><input id="current" name="current" type="password" autoComplete="current-password" required className={inputClass} /></Field> : null}
                <Field label="New password" htmlFor="next" hint={`At least ${PASSWORD_MIN} characters. A few random words work well.`}><input id="next" name="next" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN} className={inputClass} /></Field>
                <Field label="New password again" htmlFor="again"><input id="again" name="again" type="password" autoComplete="new-password" required className={inputClass} /></Field>
              </PortalForm>
            </details>
          </Section>

          <Section title="Signed-in devices">
            <Rows>
              {sessions.map((x) => (
                <li key={x.id} className="flex items-baseline justify-between gap-6 py-4 text-[15px]"><span className="font-medium">{x.device ?? 'A browser'}</span><span className="text-sm text-r-ink-2">{x.id === sessionId ? 'This device' : `Last used ${when(x.lastSeenAt)}`}</span></li>
              ))}
            </Rows>
            {sessions.length > 1 ? <div className="border-t border-r-line pt-4"><ActionButton look="line" size="sm" action={signOutElsewhereAction}>Sign out other devices</ActionButton></div> : null}
          </Section>
        </div>

        <div className="space-y-14">
          <Section title="Your home" action={<MoreLink href="/resident/documents">Documents</MoreLink>}><LeaseFacts lease={mainLease(r)} /></Section>
          {pays ? (
            <Section title="How you pay" action={<MoreLink href="/resident/payments/methods">Manage</MoreLink>}>
              {methods.length ? <dl className="divide-y divide-r-line">{methods.map((m) => <Fact key={m.id} label={methodName(m)}>{m.isDefault ? 'Used first' : ''}</Fact>)}</dl> : <Nothing title="No bank account or card saved" />}
            </Section>
          ) : null}
          <Section title="Appearance"><div className="pt-5"><ThemeToggle /></div></Section>
        </div>
      </div>
    </>
  );
}
