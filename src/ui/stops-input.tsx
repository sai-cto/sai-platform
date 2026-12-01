'use client';

import { useState } from 'react';
import { AddressInput } from './address-input';
import { Button } from './button';

/**
 * Extra stops between pick-up and drop-off, one address box each, with the same suggestions as
 * the From and To boxes (feedback round 2: every address field suggests real addresses, so Google
 * Maps can always find the route). Every box is sent under the same name, in order.
 */
export function StopsInput({ idPrefix, name, defaultValue = [], max = 8 }: { idPrefix: string; name: string; defaultValue?: string[]; max?: number }) {
  // Keys stay stable while stops are added and removed, so typed text is never moved.
  const [stops, setStops] = useState(() => defaultValue.map((value, i) => ({ key: i, value })));
  const [nextKey, setNextKey] = useState(defaultValue.length);
  return (
    <div className="space-y-2">
      {stops.map((stop, i) => (
        <div key={stop.key} className="flex items-center gap-2">
          <span className="w-14 shrink-0 text-sm text-zinc-600">{`Stop ${i + 1}`}</span>
          <div className="min-w-0 flex-1">
            <AddressInput id={`${idPrefix}-${stop.key}`} name={name} defaultValue={stop.value} />
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={() => setStops(stops.filter((s) => s.key !== stop.key))} aria-label={`Remove stop ${i + 1}`}>
            Remove
          </Button>
        </div>
      ))}
      {stops.length < max ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => {
            setStops([...stops, { key: nextKey, value: '' }]);
            setNextKey(nextKey + 1);
          }}
        >
          + Add a stop
        </Button>
      ) : null}
    </div>
  );
}
