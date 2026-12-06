/** The signed token behind a customer link, short ("…/e/1042-k7Qp9xRm2a") or long ("…/l/<token>"). */
import { resolveShortLink } from '@/core/links/short';

export async function linkTokenOf(link: string): Promise<string> {
  const path = new URL(link, 'http://localhost').pathname;
  const long = /^\/l\/([^/]+)/.exec(path);
  if (long) return long[1];
  const short = /^\/([a-z])\/([^/]+)/.exec(path);
  const token = short ? await resolveShortLink(short[1], short[2]) : null;
  if (!token) throw new Error(`Not a working customer link: ${link}`);
  return token;
}
