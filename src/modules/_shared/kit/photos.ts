/**
 * Proof photos taken in the field, stored with the platform's own private files. Runners and crew
 * need not be allowed to open every file of the business: the module's permission is checked by its
 * service, and only photos of `subjectType` are ever touched.
 */
import { and, desc, eq } from 'drizzle-orm';
import type { Scope } from '@/core/db/scope';
import { files } from '@/core/db/schema/tenant';
import { NotFoundError, ValidationError } from '@/core/errors';
import { readFile, saveFile } from '@/core/files/files';
import type { LinkFile } from '@/core/modules/contract';

const KINDS: { type: string; extension: string; matches: (b: Uint8Array) => boolean }[] = [
  { type: 'image/jpeg', extension: 'jpg', matches: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: 'image/png', extension: 'png', matches: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { type: 'image/webp', extension: 'webp', matches: (b) => String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP' },
];
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export type Photo = { bytes: Uint8Array; type: string; extension: string };

/** The photo a form sent, or null when none was taken. The bytes decide what it is, not the name. */
export async function photoFrom(form: FormData, name = 'photo'): Promise<Photo | null> {
  const file = form.get(name);
  if (!(file instanceof File) || file.size === 0) return null;
  if (file.size > MAX_PHOTO_BYTES) throw new ValidationError('That photo is larger than 10 MB. Take it again at a lower size.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = KINDS.find((k) => k.matches(bytes));
  if (!kind) throw new ValidationError('That is not a photo this app can show. Use a JPEG or PNG picture.');
  return { bytes, type: kind.type, extension: kind.extension };
}

const withFiles = (s: Scope, permission: 'files.read' | 'files.write'): Scope => ({ ...s, ctx: { ...s.ctx, permissions: new Set([...s.ctx.permissions, permission]) } });

export async function savePhoto(s: Scope, photo: Photo, subjectType: string, subjectId: string): Promise<void> {
  await saveFile(withFiles(s, 'files.write'), { filename: `photo.${photo.extension}`, contentType: photo.type, bytes: photo.bytes, subjectType, subjectId });
}

/** The photos of one record, newest first: ids to put in a `photo/<id>` address. */
export async function photosOf(s: Scope, subjectType: string, subjectId: string): Promise<{ id: string; createdAt: Date }[]> {
  return s.db.select({ id: files.id, createdAt: files.createdAt }).from(files).where(and(s.where(files), eq(files.subjectType, subjectType), eq(files.subjectId, subjectId))).orderBy(desc(files.createdAt)).limit(20);
}

export async function openPhoto(s: Scope, id: string, subjectType: string): Promise<LinkFile> {
  const { file, bytes } = await readFile(withFiles(s, 'files.read'), id);
  if (file.subjectType !== subjectType) throw new NotFoundError();
  return { filename: file.filename, contentType: file.contentType, bytes };
}
