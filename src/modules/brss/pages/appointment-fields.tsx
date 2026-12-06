'use client';

/**
 * The booking fields: type, day, 2-hour window, region → building (or street address), room,
 * contact, estimates. The building list follows the region, as on the old booking form.
 */
import { useState } from 'react';
import { Field, inputClass } from '@/ui/layout';
import { APPOINTMENT_TYPE_LABELS, BUILDINGS, isStreetAddressRegion, REGIONS, TIME_WINDOWS } from '../constants';
import type { AppointmentType, OrderType } from '../schema';

type Value = {
  type?: AppointmentType;
  day?: string | null;
  timeWindow?: string | null;
  region?: string | null;
  building?: string | null;
  room?: string | null;
  address1?: string | null;
  address2?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  elevator?: boolean;
  contactName?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  estimatedBoxes?: number | null;
  estimatedNonBoxed?: number | null;
  packingEstimateHours?: number | null;
  notes?: string | null;
  truckId?: string | null;
};

function typesFor(orderTypes: OrderType[]): AppointmentType[] {
  if (orderTypes.includes('supplies')) return ['supplies'];
  const types: AppointmentType[] = ['pickup'];
  if (orderTypes.includes('storage')) types.push('delivery');
  if (orderTypes.includes('packing') || orderTypes.includes('storage')) types.push('packing');
  return types;
}

const select = `${inputClass} h-11 sm:h-9`;

export function AppointmentFields({
  orderTypes,
  contact,
  manager,
  value,
  trucks = [],
  editing = false,
}: {
  orderTypes: OrderType[];
  contact?: { name: string; email: string; phone: string };
  manager: boolean;
  value?: Value;
  trucks?: { id: string; name: string }[];
  editing?: boolean;
}) {
  const [region, setRegion] = useState(value?.region ?? '');
  const types = typesFor(orderTypes);
  const street = isStreetAddressRegion(region);
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        {editing ? (
          <input type="hidden" name="type" value={value?.type ?? 'pickup'} />
        ) : (
          <Field label="Type" htmlFor="ap-type">
            <select id="ap-type" name="type" defaultValue={value?.type ?? types[0]} className={select} data-testid="ap-type">
              {types.map((t) => (
                <option key={t} value={t}>
                  {APPOINTMENT_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Day" htmlFor="ap-day">
          <input id="ap-day" type="date" name="day" defaultValue={value?.day ?? ''} className={select} data-testid="ap-day" />
        </Field>
        <Field label="Time window" htmlFor="ap-window">
          <select id="ap-window" name="timeWindow" defaultValue={value?.timeWindow ?? TIME_WINDOWS[0]} className={select} data-testid="ap-window">
            {TIME_WINDOWS.map((w) => (
              <option key={w}>{w}</option>
            ))}
          </select>
        </Field>
        <Field label="Region" htmlFor="ap-region">
          <select id="ap-region" name="region" value={region} onChange={(e) => setRegion(e.target.value)} className={select} data-testid="ap-region">
            <option value="">—</option>
            {REGIONS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </Field>
        {!street ? (
          <>
            <Field label="Building" htmlFor="ap-building">
              <select id="ap-building" name="building" defaultValue={value?.building ?? ''} className={select} data-testid="ap-building">
                <option value="">—</option>
                {(BUILDINGS[region] ?? []).map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </select>
            </Field>
            <Field label="Room" htmlFor="ap-room">
              <input id="ap-room" name="room" defaultValue={value?.room ?? ''} className={select} />
            </Field>
          </>
        ) : null}
      </div>
      {street ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <input type="hidden" name="building" value={region === 'Other Address' ? 'Other' : ''} />
          <Field label="Street address" htmlFor="ap-a1">
            <input id="ap-a1" name="address1" defaultValue={value?.address1 ?? ''} className={select} />
          </Field>
          <Field label="Address line 2" htmlFor="ap-a2">
            <input id="ap-a2" name="address2" defaultValue={value?.address2 ?? ''} className={select} />
          </Field>
          <Field label="City" htmlFor="ap-city">
            <input id="ap-city" name="city" defaultValue={value?.city ?? 'Ithaca'} className={select} />
          </Field>
          <Field label="State" htmlFor="ap-state">
            <input id="ap-state" name="state" defaultValue={value?.state ?? 'NY'} className={select} />
          </Field>
          <Field label="Zip" htmlFor="ap-zip">
            <input id="ap-zip" name="zip" defaultValue={value?.zip ?? ''} className={select} />
          </Field>
        </div>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Contact name" htmlFor="ap-cname">
          <input id="ap-cname" name="contactName" defaultValue={value?.contactName ?? contact?.name ?? ''} className={select} />
        </Field>
        <Field label="Contact email" htmlFor="ap-cemail">
          <input id="ap-cemail" name="contactEmail" type="email" defaultValue={value?.contactEmail ?? contact?.email ?? ''} className={select} />
        </Field>
        <Field label="Contact phone" htmlFor="ap-cphone">
          <input id="ap-cphone" name="contactPhone" defaultValue={value?.contactPhone ?? contact?.phone ?? ''} className={select} />
        </Field>
        <Field label="Estimated boxes" htmlFor="ap-boxes">
          <input id="ap-boxes" name="estimatedBoxes" inputMode="numeric" defaultValue={value?.estimatedBoxes ?? ''} className={select} />
        </Field>
        <Field label="Estimated non-boxed items" htmlFor="ap-nb">
          <input id="ap-nb" name="estimatedNonBoxed" inputMode="numeric" defaultValue={value?.estimatedNonBoxed ?? ''} className={select} />
        </Field>
        <Field label="Packing estimate (hours)" htmlFor="ap-pack">
          <input id="ap-pack" name="packingEstimateHours" inputMode="decimal" defaultValue={value?.packingEstimateHours ?? ''} className={select} />
        </Field>
        {trucks.length > 0 ? (
          <Field label="Truck" htmlFor="ap-truck">
            <select id="ap-truck" name="truckId" defaultValue={value?.truckId ?? ''} className={select}>
              <option value="">—</option>
              {trucks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
      </div>
      <Field label="Notes for the crew" htmlFor="ap-notes">
        <textarea id="ap-notes" name="notes" rows={2} defaultValue={value?.notes ?? ''} className={inputClass} />
      </Field>
      <div className="flex flex-wrap gap-4">
        <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
          <input type="checkbox" name="elevator" defaultChecked={value?.elevator} className="size-4" /> Elevator in building
        </label>
        {manager ? (
          <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0" title="Books even on a blocked date or inside the minimum notice.">
            <input type="checkbox" name="override" className="size-4" data-testid="ap-override" /> Book anyway (blocked date / short notice)
          </label>
        ) : null}
      </div>
    </div>
  );
}
