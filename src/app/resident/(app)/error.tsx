'use client';

import Link from 'next/link';
import { mainButton, Problem, quietLink } from './problem';

export default function PortalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <Problem title="This page didn’t load" body="Something went wrong on our side. If you were paying, check Payments before you try again.">
      <button type="button" onClick={reset} className={mainButton}>Try again</button>
      <Link href="/resident/payments" className={quietLink}>See my payments</Link>
    </Problem>
  );
}
