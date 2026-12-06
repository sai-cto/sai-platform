'use client';

/**
 * The housing import: paste the list, check it (nothing saved), then save. Lines that would
 * change nothing or could not be matched are shown, so a manager sees exactly what happens.
 */
import { useState, useTransition } from 'react';
import { ActionForm } from '@/ui/action-form';
import { Button } from '@/ui/button';
import { inputClass } from '@/ui/layout';
import { applyHousingAction, previewHousingAction } from '../actions';
import type { HousingResult } from '../services/manager';

export function HousingImport({ slug, mode }: { slug: string; mode: string }) {
  const [csv, setCsv] = useState('');
  const [rows, setRows] = useState<HousingResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const check = () =>
    start(async () => {
      const result = await previewHousingAction(slug, mode, csv);
      setError(result.ok ? null : (result.message ?? 'Could not check the list.'));
      setRows(result.ok ? (result.rows ?? []) : null);
    });
  return (
    <div className="space-y-4">
      <label className="block text-sm font-medium" htmlFor="housing-csv">
        Housing list (CSV: NetID, building, room; a header row is fine)
      </label>
      <textarea id="housing-csv" value={csv} onChange={(e) => { setCsv(e.target.value); setRows(null); }} rows={8} className={`${inputClass} font-mono`} data-testid="housing-csv" />
      <Button type="button" onClick={check} disabled={pending || !csv.trim()} data-testid="housing-check">
        {pending ? 'Checking…' : '1. Check the list'}
      </Button>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      {rows ? (
        <div className="space-y-3">
          <p className="text-sm">
            {rows.filter((r) => r.status === 'Ready').length} ready to update · {rows.filter((r) => r.status === 'No change').length} no change · {rows.filter((r) => r.status === 'Not a customer').length} not customers · {rows.filter((r) => r.status === 'Problem').length} problems
          </p>
          <div className="max-h-96 overflow-auto rounded border border-zinc-200">
            <table className="w-full text-sm">
              <thead className="bg-zinc-50 text-left text-xs text-zinc-500">
                <tr>
                  <th className="px-2 py-1">Line</th>
                  <th className="px-2 py-1">NetID</th>
                  <th className="px-2 py-1">Result</th>
                  <th className="px-2 py-1">Detail</th>
                </tr>
              </thead>
              <tbody data-testid="housing-results">
                {rows.map((r) => (
                  <tr key={r.line} className="border-t border-zinc-100">
                    <td className="px-2 py-1 tabular-nums">{r.line}</td>
                    <td className="px-2 py-1">{r.netId}</td>
                    <td className="px-2 py-1">{r.status}</td>
                    <td className="px-2 py-1">{r.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ActionForm action={applyHousingAction.bind(null, slug, mode)} submitLabel="2. Save the ready lines" resetOnSuccess={false}>
            <input type="hidden" name="csv" value={csv} />
          </ActionForm>
        </div>
      ) : null}
    </div>
  );
}
