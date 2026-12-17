/** What a resident keeps up to date themselves: phone, emergency contacts, which emails they get. */
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withScope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { isUuid } from '@/core/ids';
import { archiveRecord, createRecord, updateRecord } from '@/core/records/records';
import { personEntity } from '../entities';
import { P } from '../permissions';
import type { Resident } from './access';
import { emergencyContactEntity, portalAccountEntity } from './entities';
import { sareEmergencyContacts } from './schema';

const phone = z
  .string()
  .trim()
  .max(40)
  .refine((v) => v.replace(/\D/g, '').length >= 10, 'Enter a full phone number, with the area code.');

/** The same phone number the managers see on the resident's record. */
export async function updatePhone(r: Resident, raw: string): Promise<void> {
  const parsed = phone.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  await withScope(r.ctx, P.recordsWrite, (s) => updateRecord(s, personEntity, r.person.id, { phone: parsed.data }));
}

const contact = z.object({
  name: z.string().trim().min(2, 'Enter their name.').max(120),
  relationship: z.string().trim().min(2, 'Say how you know them, like “Mother”.').max(60),
  phone,
  email: z.union([z.literal(''), z.email('That email is not valid.').max(200)]),
});
const MAX_CONTACTS = 5;

export function listContacts(r: Resident) {
  return withScope(r.ctx, P.propertiesRead, (s) => s.db.select().from(sareEmergencyContacts).where(and(s.where(sareEmergencyContacts), eq(sareEmergencyContacts.personId, r.person.id))).orderBy(asc(sareEmergencyContacts.createdAt)));
}

export async function saveContact(r: Resident, id: string | null, raw: unknown): Promise<void> {
  const parsed = contact.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  const values = { ...parsed.data, email: parsed.data.email || null };
  await withScope(r.ctx, P.recordsWrite, async (s) => {
    const mine = await s.db.select({ id: sareEmergencyContacts.id }).from(sareEmergencyContacts).where(and(s.where(sareEmergencyContacts), eq(sareEmergencyContacts.personId, r.person.id)));
    if (id) {
      if (!mine.some((c) => c.id === id)) throw new NotFoundError();
      await updateRecord(s, emergencyContactEntity, id, values);
      return;
    }
    if (mine.length >= MAX_CONTACTS) throw new ValidationError(`You can keep up to ${MAX_CONTACTS} contacts.`);
    await createRecord(s, emergencyContactEntity, { ...values, personId: r.person.id });
  });
}

export async function removeContact(r: Resident, id: string): Promise<void> {
  await withScope(r.ctx, P.recordsWrite, async (s) => {
    const [row] = isUuid(id) ? await s.db.select({ id: sareEmergencyContacts.id }).from(sareEmergencyContacts).where(and(s.where(sareEmergencyContacts), eq(sareEmergencyContacts.id, id), eq(sareEmergencyContacts.personId, r.person.id))) : [];
    if (!row) throw new NotFoundError();
    await archiveRecord(s, emergencyContactEntity, id);
  });
}

export type EmailChoices = { emailRent: boolean; emailMaintenance: boolean; emailMessages: boolean; emailAnnouncements: boolean };

export async function saveEmailChoices(r: Resident, choices: EmailChoices): Promise<void> {
  await withScope(r.ctx, P.portalWrite, (s) => updateRecord(s, portalAccountEntity, r.account.id, choices));
}
