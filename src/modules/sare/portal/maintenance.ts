/**
 * Repairs from the resident's side. A request is an ordinary work order in the managers' queue; what
 * the managers change there is what the resident sees here.
 *
 * A request is private to the person who sent it, even from roommates, unless they chose to share it.
 * The managers' own notes, vendor and costs are never shown.
 */
import { and, desc, eq, gt, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { files } from '@/core/db/schema/tenant';
import { takeLock } from '@/core/db/lock';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { readFile, saveFile } from '@/core/files/files';
import { isUuid } from '@/core/ids';
import { createRecord, updateRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { formatWeekday } from '@/ui/format';
import { workOrderEntity } from '../entities';
import { P } from '../permissions';
import { sareWorkOrders, type WorkOrderStatus } from '../schema';
import { nextNumber } from '../services/maintenance';
import { livesNow, ownLease, ownPersonIds, type Resident } from './access';
import { conversationMessages, messageAboutOrder, workOrderConversation, type Message } from './messages';
import { notify, tellOffice } from './notices';
import type { Upload } from './uploads';

export const CATEGORIES = [
  { key: 'plumbing', label: 'Plumbing' },
  { key: 'electrical', label: 'Electrical' },
  { key: 'heat', label: 'Heating or cooling' },
  { key: 'appliance', label: 'Appliance' },
  { key: 'lock', label: 'Door, lock or window' },
  { key: 'pest', label: 'Pests' },
  { key: 'internet', label: 'Internet or TV' },
  { key: 'other', label: 'Something else' },
] as const;
export const categoryLabel = (key: string | null): string => CATEGORIES.find((c) => c.key === key)?.label ?? 'Repair';

/** The managers' statuses in the resident's words. */
export const RESIDENT_STATUS: Record<WorkOrderStatus, { label: string; detail: string; step: number }> = {
  new: { label: 'Received', detail: 'Next, we’ll give it to someone and arrange a time.', step: 0 },
  assigned: { label: 'Assigned', detail: 'Someone is on it and will arrange a time.', step: 1 },
  scheduled: { label: 'Scheduled', detail: 'A visit is planned.', step: 2 },
  waiting: { label: 'On hold', detail: 'We’re waiting for a part or a person.', step: 1 },
  work_done: { label: 'Work done', detail: 'The work is finished. Tell us if something isn’t right.', step: 3 },
  completed: { label: 'Completed', detail: 'This request is closed.', step: 3 },
  canceled: { label: 'Cancelled', detail: 'This request was cancelled.', step: 0 },
};
export const CLOSED: WorkOrderStatus[] = ['work_done', 'completed', 'canceled'];

const input = z.object({
  leaseId: z.string(),
  category: z.enum(CATEGORIES.map((c) => c.key) as [string, ...string[]], { message: 'Choose what it’s about.' }),
  urgency: z.enum(['urgent', 'normal', 'low'], { message: 'Choose how urgent it is.' }),
  description: z.string().trim().min(10, 'Tell us a little more, so we send the right person.').max(4000, 'That description is too long.'),
  entry: z.enum(['anytime', 'call_first'], { message: 'Tell us whether we may come in when you’re out.' }),
  entryNotes: z.string().trim().max(500, 'Please shorten the notes about getting in.'),
  shared: z.boolean(),
});

const REQUESTS_PER_DAY = 10;
const PHOTO_SUBJECT = workOrderEntity.key;

export async function createRequest(r: Resident, raw: unknown, photos: Upload[]): Promise<string> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  const lease = ownLease(r, parsed.data.leaseId);
  if (!livesNow(lease)) throw new ValidationError('Requests are for the home you live in now. Message the office about anything else.');
  return withScope(r.ctx, P.maintenanceWrite, async (s) => {
    await takeLock(s, 'work-order-number');
    // Counted whatever became of them: cancelling one does not make room for another.
    const sent = await s.db.$count(sareWorkOrders, and(s.where(sareWorkOrders, 'include'), eq(sareWorkOrders.residentId, lease.personId), gt(sareWorkOrders.createdAt, sql`now() - interval '1 day'`)));
    if (sent >= REQUESTS_PER_DAY) throw new ValidationError('You’ve sent a lot of requests today. Please add to one of those, or call the office.');
    const order = await createRecord(s, workOrderEntity, {
      number: await nextNumber(s), unitId: lease.unit.id, propertyId: lease.property.id, leaseId: lease.id, residentId: lease.personId, type: 'resident', status: 'new',
      priority: parsed.data.urgency, category: parsed.data.category, description: parsed.data.description, entryPermission: parsed.data.entry, entryNotes: parsed.data.entryNotes || null,
      sharedWithLease: parsed.data.shared, requestedBy: r.name, requestedAt: new Date(),
    });
    for (const photo of photos) await saveFile(s, { ...photo, subjectType: PHOTO_SUBJECT, subjectId: order.id });
    await notify(s, { personIds: [lease.personId], kind: 'maintenance', title: `Request #${order.number} received`, body: `${categoryLabel(order.category)}: ${short(order.description)}`, path: `maintenance/${order.id}`, dedupeKey: `order:${order.id}:new` });
    await tellOffice(s, { subject: `${order.priority === 'urgent' ? 'Urgent repair' : 'Repair'} request #${order.number}, ${lease.unit.name}`, body: `${r.name}, ${categoryLabel(order.category)}:\n${order.description}\n\n${order.entryPermission === 'anytime' ? 'You may go in when they’re out.' : 'Contact them before going in.'}`, path: `maintenance/${order.id}` });
    return order.id;
  });
}

const short = (text: string) => (text.length > 140 ? `${text.slice(0, 140).trimEnd()}…` : text);

function visibleTo(r: Resident) {
  const homes = r.leases.filter((l) => l.livesThere).map((l) => l.id);
  const own = inArray(sareWorkOrders.residentId, ownPersonIds(r));
  return homes.length ? or(own, and(inArray(sareWorkOrders.leaseId, homes), eq(sareWorkOrders.sharedWithLease, true))) : own;
}

/** Only what a resident may see of a work order: no vendor, cost or staff notes. */
const SHOWN = {
  id: sareWorkOrders.id, number: sareWorkOrders.number, status: sareWorkOrders.status, priority: sareWorkOrders.priority, category: sareWorkOrders.category, description: sareWorkOrders.description,
  requestedAt: sareWorkOrders.requestedAt, scheduledOn: sareWorkOrders.scheduledOn, completedOn: sareWorkOrders.completedOn, entryPermission: sareWorkOrders.entryPermission, entryNotes: sareWorkOrders.entryNotes,
  sharedWithLease: sareWorkOrders.sharedWithLease, residentId: sareWorkOrders.residentId, leaseId: sareWorkOrders.leaseId,
};

export function listRequests(r: Resident) {
  return withScope(r.ctx, P.maintenanceRead, (s) => s.db.select(SHOWN).from(sareWorkOrders).where(and(s.where(sareWorkOrders), visibleTo(r))).orderBy(desc(sareWorkOrders.requestedAt)).limit(200));
}
export type Request = Awaited<ReturnType<typeof listRequests>>[number];

async function ownRequest(s: Scope, r: Resident, id: string): Promise<Request> {
  const [row] = isUuid(id) ? await s.db.select(SHOWN).from(sareWorkOrders).where(and(s.where(sareWorkOrders), eq(sareWorkOrders.id, id), visibleTo(r))) : [];
  if (!row) throw new NotFoundError('That request was not found.');
  return row;
}

export type RequestDetail = { request: Request; mine: boolean; messages: Message[]; photos: { id: string; filename: string; contentType: string }[] };

export function openRequest(r: Resident, id: string): Promise<RequestDetail> {
  return withScope(r.ctx, P.portalWrite, async (s) => {
    const request = await ownRequest(s, r, id);
    const mine = ownPersonIds(r).includes(request.residentId ?? '');
    const [conversation, photos] = await Promise.all([mine ? workOrderConversation(s, request.residentId!, id) : null, photosOf(s, id)]);
    return { request, mine, photos, messages: await conversationMessages(s, conversation, 'resident') };
  });
}

export type RequestPhoto = Awaited<ReturnType<typeof photosOf>>[number];

export function photosOf(s: Scope, orderId: string) {
  return s.db.select({ id: files.id, filename: files.filename, contentType: files.contentType }).from(files).where(and(s.where(files), eq(files.subjectType, PHOTO_SUBJECT), eq(files.subjectId, orderId))).orderBy(files.createdAt);
}

export function writeAboutRequest(r: Resident, id: string, body: string): Promise<void> {
  return withScope(r.ctx, P.portalWrite, async (s) => {
    const request = await ownRequest(s, r, id);
    if (!request.residentId || !ownPersonIds(r).includes(request.residentId)) throw new ValidationError('Only the person who sent this request can write about it.');
    await messageAboutOrder(s, request.residentId, request, body);
  });
}

/** Takes back a request nobody has started on. */
export function cancelRequest(r: Resident, id: string): Promise<void> {
  return withScope(r.ctx, P.maintenanceWrite, async (s) => {
    const request = await ownRequest(s, r, id);
    if (!ownPersonIds(r).includes(request.residentId ?? '')) throw new ValidationError('Only the person who sent this request can cancel it.');
    if (request.status !== 'new') throw new ValidationError('We’ve already started on this one. Send a message instead.');
    await updateRecord(s, workOrderEntity, id, { status: 'canceled' });
  });
}

/** A repair photo's address among the staff app's files (ModuleManifest.staffFiles). */
export const REPAIR_PHOTO = 'repair-photo/';

/** The same photo for staff who work the queue: they need not be allowed to open every file of the business. */
export function orderPhoto(ctx: BusinessContext, fileId: string) {
  return withScope(ctx, P.maintenanceRead, async (s) => {
    const { file, bytes } = await readFile({ ...s, ctx: { ...s.ctx, permissions: new Set([...s.ctx.permissions, 'files.read']) } }, fileId);
    if (file.subjectType !== PHOTO_SUBJECT) throw new NotFoundError();
    return { filename: file.filename, contentType: file.contentType, bytes };
  });
}

/** A photo of a request the resident can see. */
export function requestPhoto(r: Resident, fileId: string) {
  return withScope(r.ctx, 'files.read', async (s) => {
    const { file, bytes } = await readFile(s, fileId);
    if (file.subjectType !== PHOTO_SUBJECT || !file.subjectId) throw new NotFoundError();
    await ownRequest(s, r, file.subjectId);
    return { filename: file.filename, contentType: file.contentType, bytes };
  });
}

type Order = typeof sareWorkOrders.$inferSelect;

/** Tells the resident when a manager moved their request along (called by services/maintenance.ts). */
export async function tellAboutOrder(s: Scope, before: Order, after: Order): Promise<void> {
  if (!after.residentId || (before.status === after.status && before.scheduledOn === after.scheduledOn)) return;
  const status = RESIDENT_STATUS[after.status];
  const when = after.status === 'scheduled' && after.scheduledOn ? ` for ${formatWeekday(after.scheduledOn)}` : '';
  await notify(s, { personIds: [after.residentId], kind: 'maintenance', title: `Request #${after.number}: ${status.label.toLowerCase()}${when}`, body: status.detail, path: `maintenance/${after.id}` });
}
