/**
 * Estimates and invoices brought over from Movegistics carry notes for staff in their text ("imported
 * from Movegistics", "line items were not in the export"). The records stay exactly as imported
 * (an estimate's snapshot is frozen); customers are shown the text without those notes.
 */
const TITLE_NOTE = / \(imported from Movegistics\)$/;
const TOTAL_LINE = /^Movegistics (?:estimate|invoice \S+) total \(line items were not in the export\)$/;
const REMARK = /^Imported from Movegistics \(made by .*\)\. Balance as Movegistics showed it on import\.$/;

export const IMPORTED_LINE_LABEL = 'Moving services';

export const customerTitle = (title: string): string => title.replace(TITLE_NOTE, '');
export const customerLineName = (name: string): string => (TOTAL_LINE.test(name) ? IMPORTED_LINE_LABEL : name);
export const customerRemarks = (remarks: string | null): string | null => (remarks && REMARK.test(remarks.trim()) ? null : remarks);

/** A snapshot as the customer reads it. */
export function forCustomer<T extends { title: string; lines: { name: string }[] }>(snapshot: T): T {
  return { ...snapshot, title: customerTitle(snapshot.title), lines: snapshot.lines.map((l) => ({ ...l, name: customerLineName(l.name) })) };
}
