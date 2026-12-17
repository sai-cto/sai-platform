import type { ReactNode } from 'react';

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-r-ink';
export const mainButton = `inline-flex h-12 cursor-pointer items-center justify-center rounded-full bg-r-red px-6 font-r-body text-[15px] font-semibold text-on-accent transition-colors duration-150 hover:bg-r-red-deep ${FOCUS}`;
export const quietLink = `inline-flex min-h-11 items-center rounded-sm text-sm font-semibold text-r-ink underline decoration-r-line-2 decoration-1 underline-offset-4 hover:decoration-r-ink ${FOCUS}`;

/** What went wrong, and the way on. Plain markup: it must work even when the portal's own pages cannot load. */
export function Problem({ title, body, children }: { title: string; body: string; children: ReactNode }) {
  return (
    <div className="max-w-xl">
      <h1 className="mb-4 font-r-head text-[28px] leading-tight font-semibold tracking-[-0.015em] text-balance text-r-ink sm:text-[34px]">{title}</h1>
      <p className="mb-8 text-[17px] text-r-ink-2">{body}</p>
      <div className="flex flex-wrap items-center gap-6">{children}</div>
    </div>
  );
}
