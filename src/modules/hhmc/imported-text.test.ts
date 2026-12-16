import { describe, expect, it } from 'vitest';
import { customerLineName, customerRemarks, customerTitle, forCustomer, IMPORTED_LINE_LABEL } from './imported-text';

describe('text brought over from Movegistics, as customers see it', () => {
  it('drops the staff notes from the title, the one line and the remarks', () => {
    expect(customerTitle('Estimate ES000001 (imported from Movegistics)')).toBe('Estimate ES000001');
    expect(customerLineName('Movegistics estimate total (line items were not in the export)')).toBe(IMPORTED_LINE_LABEL);
    expect(customerLineName('Movegistics invoice IN000001 total (line items were not in the export)')).toBe(IMPORTED_LINE_LABEL);
    expect(customerRemarks('Imported from Movegistics (made by Pat Example). Balance as Movegistics showed it on import.')).toBeNull();
  });

  it('leaves everything else alone, and never changes the stored snapshot', () => {
    const snapshot = { title: 'Local Move', lines: [{ name: '3 Men – Load' }], depositBp: 2000 };
    expect(forCustomer(snapshot)).toEqual(snapshot);
    const imported = Object.freeze({ title: 'Estimate ES000001 (imported from Movegistics)', lines: [] });
    expect(forCustomer(imported).title).toBe('Estimate ES000001');
    expect(imported.title).toContain('imported');
    expect(customerRemarks('Call before arriving')).toBe('Call before arriving');
    expect(customerRemarks(null)).toBeNull();
  });
});
