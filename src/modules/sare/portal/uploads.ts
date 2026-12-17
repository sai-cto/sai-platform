/** Files sent through the portal: what they really are is read from their first bytes, not the name. */
import { ValidationError } from '@/core/errors';
import { MAX_FILE_BYTES } from '@/core/files/files';

export type Upload = { filename: string; contentType: string; bytes: Uint8Array };

const starts = (bytes: Uint8Array, ...head: number[]) => head.every((b, i) => bytes[i] === b);
const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));

export function fileKind(bytes: Uint8Array): string | null {
  if (starts(bytes, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(bytes, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'image/webp';
  if (ascii(bytes, 0, 5) === '%PDF-') return 'application/pdf';
  return null;
}

export const MAX_PHOTOS = 5;

async function read(file: File, allowed: string[], wanted: string): Promise<Upload> {
  if (file.size > MAX_FILE_BYTES) throw new ValidationError(`${file.name} is larger than 10 MB.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const contentType = fileKind(bytes);
  if (!contentType || !allowed.includes(contentType)) throw new ValidationError(`${file.name} can’t be used. ${wanted}`);
  return { filename: file.name, contentType, bytes };
}

const filesOf = (form: FormData, name: string) => form.getAll(name).filter((v): v is File => v instanceof File && v.size > 0);

/** Photos (or a PDF) with a request. */
export async function photosFrom(form: FormData, name = 'photos'): Promise<Upload[]> {
  const files = filesOf(form, name);
  if (files.length > MAX_PHOTOS) throw new ValidationError(`Add at most ${MAX_PHOTOS} files.`);
  return Promise.all(files.map((f) => read(f, ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'], 'Add a JPEG, PNG or WebP photo, or a PDF.')));
}

export async function documentFrom(form: FormData, name = 'file'): Promise<Upload> {
  const [file] = filesOf(form, name);
  if (!file) throw new ValidationError('Choose the file to share.');
  return read(file, ['application/pdf', 'image/jpeg', 'image/png'], 'Share a PDF, JPEG or PNG.');
}
