import type { Metadata } from 'next';
import { LinkNotFound } from '../_components/link-not-found';

export const metadata: Metadata = { title: 'Link not working', robots: { index: false, follow: false } };

export default function NotFound() {
  return <LinkNotFound />;
}
