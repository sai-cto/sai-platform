'use client';

/** The time left until today's cutoff, kept right while the page stays open on the desk. */
import { useEffect, useState } from 'react';
import { spell } from '../rules';

export function CutoffClock({ minutes, cutoff }: { minutes: number; cutoff: string }) {
  const [left, setLeft] = useState(minutes);
  useEffect(() => {
    const opened = Date.now();
    const tick = () => setLeft(minutes - Math.floor((Date.now() - opened) / 60_000));
    const timer = setInterval(tick, 15_000);
    return () => clearInterval(timer);
  }, [minutes]);
  return <span data-testid="cutoff">{left > 0 ? `${spell(left)} until the ${cutoff} cutoff` : `The ${cutoff} cutoff has passed. What arrives now goes out tomorrow`}</span>;
}
