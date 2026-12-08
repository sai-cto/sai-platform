/**
 * The signing rules (SIGN-1): NY moves sign once (one tick box and a typed name); interstate moves
 * keep the initials. No database: these are the checks made before anything is written.
 */
import { describe, expect, it } from 'vitest';
import type { EstimateSnapshot } from '../schema';
import { certificateHtml, clausesFor, consentLabelFor, INITIALS_CONSENT_LABEL, SINGLE_CONSENT_LABEL, signingFlowFor, validateEsign, type SignatureCertificate } from './esign';

const snapshot = { valuation: 'Basic Coverage: $0.60 per pound per article, at no charge.', termsTitle: 'Terms & Conditions – Local' } as EstimateSnapshot;
const base = { consent: true, initials: {}, signatureName: 'Avery Signer', ip: null, userAgent: null };

describe('which signing flow a move gets', () => {
  it('local and intrastate (NY) moves sign once; interstate moves initial', () => {
    expect(signingFlowFor('local')).toBe('single');
    expect(signingFlowFor('intrastate')).toBe('single');
    expect(signingFlowFor('interstate')).toBe('initials');
  });

  it('the NY tick box covers the Terms & Conditions and signing electronically', () => {
    expect(consentLabelFor('single')).toBe(SINGLE_CONSENT_LABEL);
    expect(SINGLE_CONSENT_LABEL).toBe('I have read and agree to the Terms & Conditions and agree to sign electronically.');
    expect(consentLabelFor('initials')).toBe(INITIALS_CONSENT_LABEL);
  });
});

describe('NY moves: one tick box and one typed name', () => {
  const clauses = clausesFor(snapshot, 'v1', false, 'single');

  it('shows only the consumer information, with nothing to initial: no valuation card on the page', () => {
    expect(clauses.map((c) => c.key)).toEqual(['booklets']);
    expect(clauses.some((c) => c.text.includes('per pound'))).toBe(false);
  });

  it('signs with the box ticked and a full name, and needs no initials', () => {
    expect(validateEsign(base, clauses, 'single')).toEqual({ name: 'Avery Signer', initials: {} });
  });

  it('an unticked box blocks signing', () => {
    expect(() => validateEsign({ ...base, consent: false }, clauses, 'single')).toThrow(/Tick the box to agree to the Terms & Conditions/);
  });

  it('a missing name blocks signing', () => {
    expect(() => validateEsign({ ...base, signatureName: ' ' }, clauses, 'single')).toThrow(/full name/);
  });

  it('ignores anything sent as initials', () => {
    expect(validateEsign({ ...base, initials: { valuation: 'AS' } }, clauses, 'single').initials).toEqual({});
  });
});

describe('interstate moves: the initials stay', () => {
  const clauses = clausesFor({ ...snapshot, termsTitle: 'Terms & Conditions – Interstate' } as EstimateSnapshot, 'v1', false, 'initials');
  const all = { valuation: 'AS', terms: 'AS', booklets: 'AS' };

  it('still has the valuation, terms and consumer information to initial', () => {
    expect(clauses.map((c) => c.key)).toEqual(['valuation', 'terms', 'booklets']);
  });

  it('a missing valuation initial blocks signing', () => {
    expect(() => validateEsign({ ...base, initials: { ...all, valuation: '' } }, clauses, 'initials')).toThrow(/Initial the "Valuation/);
  });

  it('signs with every initial, the consent and the name', () => {
    expect(validateEsign({ ...base, initials: all }, clauses, 'initials')).toEqual({ name: 'Avery Signer', initials: all });
  });
});

describe('the signature block on the signed copy', () => {
  const certificate: SignatureCertificate = {
    estimateNumber: 'E-1',
    estimateVersion: 1,
    signerName: 'Avery Signer',
    consent: { version: 'esign-consent-v2-2026-12', text: 'Consent text', at: '2026-12-08T10:00:00.000Z' },
    clauses: [{ key: 'valuation', title: 'Valuation (liability for loss or damage)', textSha256: 'a'.repeat(64), at: '2026-12-08T10:00:00.000Z' }],
    intent: 'Intent',
    termsVersion: 'v1',
    termsPdfSha256: null,
    documentSha256: 'b'.repeat(64),
    ip: '203.0.113.7',
    userAgent: 'Test browser',
    signedAt: '2026-12-08T10:00:00.000Z',
    previousRecordSha256: null,
    recordSha256: 'c'.repeat(64),
  };

  it('shows the valuation, the tick box, the T&C link and the flow for new signatures', () => {
    const html = certificateHtml({
      ...certificate,
      signingFlow: 'single',
      consentCheckbox: { label: SINGLE_CONSENT_LABEL, checked: true },
      valuation: { title: 'Valuation (liability for loss or damage)', text: snapshot.valuation, textSha256: 'd'.repeat(64) },
      termsUrl: 'https://hiredhandsmoving.com/moving-contract',
    });
    expect(html).toContain('How it was signed');
    expect(html).toContain('Valuation agreed to');
    expect(html).toContain('$0.60 per pound per article');
    expect(html).toContain('ticked');
    expect(html).toContain('https://hiredhandsmoving.com/moving-contract');
    expect(html).toContain('Shown: Valuation');
    expect(html).toContain('203.0.113.7');
  });

  it('older signatures (no new fields) render as before', () => {
    const html = certificateHtml({ ...certificate, clauses: [{ ...certificate.clauses[0], initials: 'AS' }] });
    expect(html).toContain('Initialed: Valuation');
    expect(html).not.toContain('How it was signed');
    expect(html).not.toContain('Terms &amp; Conditions link');
  });
});
