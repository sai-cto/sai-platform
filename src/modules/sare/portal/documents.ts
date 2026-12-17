/** Documents shared with residents: their lease, building policies, move-in and move-out papers. */
import { and, desc, eq, inArray, isNull, ne, or } from 'drizzle-orm';
import { z } from 'zod';
import { withScope, type Scope } from '@/core/db/scope';
import { NotFoundError, ValidationError } from '@/core/errors';
import { readFile, saveFile } from '@/core/files/files';
import { isUuid } from '@/core/ids';
import { archiveRecord, createRecord } from '@/core/records/records';
import type { BusinessContext } from '@/core/tenancy/context';
import { P } from '../permissions';
import { sareLeaseParties, sareLeases, sareProperties, sareUnits } from '../schema';
import type { Resident } from './access';
import { peopleLivingIn } from './announcements';
import { documentEntity } from './entities';
import { notify } from './notices';
import { sareDocuments, type DocumentKind } from './schema';
import type { Upload } from './uploads';

export type ResidentDocument = typeof sareDocuments.$inferSelect;
export const DOCUMENT_KINDS: { key: DocumentKind; label: string }[] = [
  { key: 'lease', label: 'Lease' },
  { key: 'policy', label: 'Building policy' },
  { key: 'move_in', label: 'Move-in' },
  { key: 'move_out', label: 'Move-out' },
  { key: 'notice', label: 'Notice' },
  { key: 'other', label: 'Other' },
];
export const kindLabel = (kind: DocumentKind) => DOCUMENT_KINDS.find((k) => k.key === kind)?.label ?? 'Document';

/**
 * Who sees a document: the people on its lease; with no lease, whoever lives in its property; with
 * neither, every resident (also for a while after moving out: that is when move-out papers matter).
 * A co-signer sees the papers of the lease they signed for, not the building's.
 */
function visibleTo(r: Resident) {
  const leases = r.leases.map((l) => l.id);
  const payers = r.leases.filter((l) => l.seesMoney).map((l) => l.id);
  const homes = [...new Set(r.leases.filter((l) => l.livesThere).map((l) => l.property.id))];
  return or(
    // The lease itself names the rent, which an occupant (a partner, a child) does not see.
    and(inArray(sareDocuments.leaseId, leases), or(ne(sareDocuments.kind, 'lease'), inArray(sareDocuments.leaseId, payers))),
    homes.length ? and(isNull(sareDocuments.leaseId), or(isNull(sareDocuments.propertyId), inArray(sareDocuments.propertyId, homes))) : undefined,
  );
}

export function documentsFor(r: Resident): Promise<ResidentDocument[]> {
  return withScope(r.ctx, P.portalRead, (s) => s.db.select().from(sareDocuments).where(and(s.where(sareDocuments), visibleTo(r))).orderBy(desc(sareDocuments.createdAt)).limit(200));
}

export function openDocument(r: Resident, id: string) {
  return withScope(r.ctx, 'files.read', async (s) => {
    const [row] = isUuid(id) ? await s.db.select().from(sareDocuments).where(and(s.where(sareDocuments), eq(sareDocuments.id, id), visibleTo(r))) : [];
    if (!row) throw new NotFoundError();
    const { file, bytes } = await readFile(s, row.fileId);
    return { filename: file.filename, contentType: file.contentType, bytes };
  });
}

const input = z.object({
  title: z.string().trim().min(2, 'Give the document a title').max(150),
  kind: z.enum(['lease', 'policy', 'move_in', 'move_out', 'notice', 'other'], { message: 'Choose a kind' }),
  /** "all", "property:<id>" or "lease:<id>". */
  audience: z.string(),
});

async function audienceOf(s: Scope, raw: string): Promise<{ leaseId: string | null; propertyId: string | null; personIds: string[] }> {
  const [what, id] = raw.split(':');
  if (raw === 'all') return { leaseId: null, propertyId: null, personIds: await peopleLivingIn(s, null) };
  if (!isUuid(id ?? '')) throw new ValidationError('Choose who the document is for.');
  if (what === 'property') {
    if (!(await s.db.$count(sareProperties, and(s.where(sareProperties), eq(sareProperties.id, id))))) throw new ValidationError('Choose a property from the list.');
    return { leaseId: null, propertyId: id, personIds: await peopleLivingIn(s, id) };
  }
  if (what !== 'lease' || !(await s.db.$count(sareLeases, and(s.where(sareLeases), eq(sareLeases.id, id))))) throw new ValidationError('Choose a lease from the list.');
  const parties = await s.db.select({ personId: sareLeaseParties.personId }).from(sareLeaseParties).where(and(s.where(sareLeaseParties), eq(sareLeaseParties.leaseId, id)));
  return { leaseId: id, propertyId: null, personIds: parties.map((p) => p.personId) };
}

export async function shareDocument(ctx: BusinessContext, raw: unknown, upload: Upload): Promise<ResidentDocument> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  const { title, kind, audience } = parsed.data;
  // A lease names people and money: it goes to its own lease, never to a whole building by mistake.
  if (kind === 'lease' && !audience.startsWith('lease:')) throw new ValidationError('A lease can only be shared with the people on it. Choose the lease.');
  return withScope(ctx, P.portalWrite, async (s) => {
    const { leaseId, propertyId, personIds } = await audienceOf(s, audience);
    const file = await saveFile(s, { ...upload, subjectType: documentEntity.key });
    const document = await createRecord(s, documentEntity, { title, kind, fileId: file.id, leaseId, propertyId });
    await notify(s, { personIds, kind: 'document', title: `New document: ${title}`, path: 'documents', dedupeKey: `document:${document.id}` });
    return document;
  });
}

export function withdrawDocument(ctx: BusinessContext, id: string): Promise<void> {
  return withScope(ctx, P.portalWrite, (s) => archiveRecord(s, documentEntity, id));
}

export function listSharedDocuments(s: Scope) {
  return s.db
    .select({ document: sareDocuments, property: sareProperties.name, unit: sareUnits.name })
    .from(sareDocuments)
    .leftJoin(sareProperties, eq(sareProperties.id, sareDocuments.propertyId))
    .leftJoin(sareLeases, eq(sareLeases.id, sareDocuments.leaseId))
    .leftJoin(sareUnits, eq(sareUnits.id, sareLeases.unitId))
    .where(s.where(sareDocuments))
    .orderBy(desc(sareDocuments.createdAt))
    .limit(200);
}
