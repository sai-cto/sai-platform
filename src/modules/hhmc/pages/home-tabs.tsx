/** Today | Performance: the two views of the HHMC home page (Performance = the old Dashboard). */
import Link from 'next/link';
import { cn } from '@/ui/cn';

export function HomeTabs({ basePath, current }: { basePath: string; current: 'today' | 'performance' }) {
  const tabs = [
    { key: 'today', label: 'Today', href: basePath },
    { key: 'performance', label: 'Performance', href: `${basePath}/performance` },
  ] as const;
  return (
    <nav aria-label="Home views" className="mb-5 flex gap-1 border-b border-zinc-200 print:hidden">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={t.key === current ? 'page' : undefined}
          className={cn(
            '-mb-px inline-flex min-h-11 items-center border-b-2 px-3 text-sm font-medium sm:min-h-9',
            t.key === current ? 'border-zinc-900 text-zinc-900' : 'border-transparent text-zinc-600 hover:border-zinc-300 hover:text-zinc-900',
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
