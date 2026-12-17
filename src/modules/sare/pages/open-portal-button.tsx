'use client';

import { ExternalLink } from 'lucide-react';
import { useState, useTransition } from 'react';
import { Button } from '@/ui/button';
import { openPortalAsAction } from '../portal/office-actions';

/** Test mode: the resident portal in a new tab, signed in as this made-up resident. */
export function OpenPortalButton({ slug, mode, personId, name }: { slug: string; mode: string; personId: string; name: string }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const open = () => {
    // Opened at once, while it still counts as the click; a tab opened after the answer is blocked.
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    start(async () => {
      const result = await openPortalAsAction(slug, mode, personId);
      setError(result.ok ? null : (result.message ?? 'That did not work.'));
      if (!result.ok || !result.url) tab?.close();
      else if (tab) tab.location.href = result.url;
      else window.location.assign(result.url);
    });
  };
  return (
    <span className="inline-flex items-center gap-2">
      {error ? <span role="alert" className="text-xs text-red-700">{error}</span> : null}
      <Button size="sm" variant="secondary" disabled={pending} onClick={open} aria-label={`Open the portal as ${name}`}>
        <ExternalLink className="size-3.5" aria-hidden="true" /> {pending ? 'Opening…' : 'Open portal'}
      </Button>
    </span>
  );
}
