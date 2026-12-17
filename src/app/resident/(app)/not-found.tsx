import Link from 'next/link';
import { mainButton, Problem } from './problem';

export default function NotFound() {
  return (
    <Problem title="We can’t find that page" body="It may have been removed, or it isn’t yours to see.">
      <Link href="/resident" className={mainButton}>Back to home</Link>
    </Problem>
  );
}
