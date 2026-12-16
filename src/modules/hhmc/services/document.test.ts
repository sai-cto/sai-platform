import { describe, expect, it } from 'vitest';
import type { hhmcEstimates } from '../schema';
import { brandOf, settingsDefaults } from '../settings';
import { estimateDocument } from './document';

const signed = (valuationInitials: string | null) =>
  ({
    estimateNumber: 'E-000001', version: 1, sentAt: new Date('2026-12-16T15:00:00Z'), expiresAt: null, signedAt: new Date('2026-12-16T16:00:00Z'),
    signatureName: 'Pat Example', signedIp: null, valuationInitials, subtotalCents: 10_000, serviceTaxCents: 0, convenienceFeeCents: 0, totalCents: 10_000, depositCents: 2_000,
    snapshot: {
      title: 'Estimate', customerName: 'Pat Example', customerEmail: null, originAddress: null, destinationAddress: null, extraStops: [], moveDate: null, arrivalWindow: null,
      serviceType: 'local', jobType: 'Residential', crewSize: 2, trucks: 1, scopeOfWork: null, lines: [], sections: {}, serviceTaxOn: false, convenienceFeeOn: false,
      serviceTaxBp: 0, convenienceFeeBp: 0, depositBp: 2_000, terms: [],
    },
  }) as unknown as typeof hhmcEstimates.$inferSelect;

describe('signed copy', () => {
  it('leaves out the valuation initials line when the customer signed once (NY)', () => {
    const html = estimateDocument('HHMC', signed(null));
    expect(html).toContain('Signed by <b>Pat Example</b>');
    expect(html).not.toContain('Valuation initialed');
  });

  it('keeps the initials on copies that have them', () => {
    expect(estimateDocument('HHMC', signed('PE'))).toContain('Valuation initialed: <b>PE</b>');
  });
});

describe('brandOf', () => {
  it('never passes the managers\' placeholder note on to customers', () => {
    expect(brandOf(settingsDefaults, 'HHMC').footer).toBe('Questions? Reply to the email this came with.');
  });

  it('keeps a footer HHMC wrote itself', () => {
    expect(brandOf({ ...settingsDefaults, brandFooterText: 'Call us (any day).' }, 'HHMC').footer).toBe('Call us (any day).');
  });
});
