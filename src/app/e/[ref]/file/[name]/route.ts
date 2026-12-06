import { resolveShortLink } from '@/core/links/short';
import { serveLinkFile } from '@/server/link-file';

/** A file a short customer link may open ("/e/<number>-<code>/file/<name>"). */
export async function GET(_request: Request, { params }: { params: Promise<{ ref: string; name: string }> }) {
  const { ref, name } = await params;
  const token = await resolveShortLink('e', ref);
  return serveLinkFile(token, name);
}
