import type { ReactNode } from 'react';
import { cn } from './cn';

const TONES = {
  // Managers' feedback round 2: more color. Stronger fills, dark text (contrast stays above 7:1).
  neutral: 'bg-zinc-100 text-zinc-800 ring-zinc-300',
  green: 'bg-emerald-100 text-emerald-900 ring-emerald-300',
  amber: 'bg-amber-100 text-amber-900 ring-amber-300',
  red: 'bg-red-100 text-red-900 ring-red-300',
  blue: 'bg-sky-100 text-sky-900 ring-sky-300',
  violet: 'bg-violet-100 text-violet-900 ring-violet-300',
} as const;

export type BadgeTone = keyof typeof TONES;

export function Badge({
  children,
  tone = 'neutral',
  className,
}: {
  children: ReactNode;
  tone?: BadgeTone;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded px-1.5 py-0.5 text-xs leading-4 font-semibold whitespace-nowrap ring-1 ring-inset',
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
