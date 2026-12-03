/**
 * The work request's status pills and next action (launch review): Payment, Booking and Customer
 * notified never stand in for each other. Pure function: no database.
 */
import { describe, expect, it } from 'vitest';
import { jobStatus, type JobStatusInput } from '@/modules/hhmc/services/job-status';

const base: JobStatusInput = {
  today: '2027-03-10',
  stage: 'estimate_sent',
  bookingStatus: null,
  bookingIssue: null,
  quoteLines: 2,
  estimate: { status: 'signed', deliveryStatus: 'sent', depositCents: 15600, viewedAt: new Date() },
  depositReceivedCents: 16224,
  depositCovered: true,
  refundedCents: 0,
  refundPending: false,
  days: [{ dayDate: '2027-03-20', trucks: 1, actualTime: [], actualMinutes: null, timeDecision: null, trucksReserved: 0 }],
  invoice: null,
  emails: [{ kind: 'estimate', status: 'sent', createdAt: new Date('2027-03-01T12:00:00Z') }],
  invites: { active: 0, changes: 0, shouldCancel: false },
};

describe('work request status', () => {
  it('paid but not booked: the Payment pill is green, the Booking pill says "Paid, needs scheduling", and the next action is to book or refund', () => {
    const s = jobStatus({ ...base, bookingStatus: 'needs_scheduling', bookingIssue: 'No truck is free on Mar 20.' });
    expect(s.payment).toMatchObject({ tone: 'green', label: 'Deposit paid $162.24' });
    expect(s.booking).toMatchObject({ tone: 'red', label: 'Paid, needs scheduling', detail: 'No truck is free on Mar 20.' });
    expect(s.next.kind).toBe('book');
  });

  it('booked with a truck missing is not shown as plainly booked', () => {
    const s = jobStatus({ ...base, stage: 'booked', bookingStatus: 'confirmed', emails: [...base.emails, { kind: 'booking' as const, status: 'sent', createdAt: new Date('2027-03-02T12:00:00Z') }].reverse() });
    expect(s.booking).toMatchObject({ tone: 'red', label: 'Booked · no truck' });
    expect(s.next.kind).toBe('truck');
    const ok = jobStatus({ ...base, stage: 'booked', bookingStatus: 'confirmed', days: [{ ...base.days[0], trucksReserved: 1 }] });
    expect(ok.booking).toMatchObject({ tone: 'green', label: 'Booked' });
    // Booked, but nothing told the customer yet.
    expect(ok.notified).toMatchObject({ tone: 'amber', label: 'Booking not emailed' });
    expect(ok.next.kind).toBe('email_booking');
  });

  it('a labor-only day needs no truck', () => {
    const s = jobStatus({ ...base, stage: 'booked', days: [{ ...base.days[0], trucks: 0, trucksReserved: 0 }], invites: { active: 1, changes: 0, shouldCancel: false } });
    expect(s.booking.label).toBe('Booked');
  });

  it('an estimate prepared but not emailed says so', () => {
    const s = jobStatus({ ...base, depositCovered: false, depositReceivedCents: 0, estimate: { status: 'sent', deliveryStatus: 'not_sent', depositCents: 15600, viewedAt: null }, emails: [] });
    expect(s.notified).toMatchObject({ tone: 'amber', label: 'Estimate not emailed' });
    expect(s.next.kind).toBe('email_estimate');
    expect(s.payment.label).toBe('Nothing paid yet');
  });

  it('after the move: hours first, then the invoice; a pending refund comes before everything', () => {
    const past = { ...base, stage: 'booked' as const, days: [{ ...base.days[0], dayDate: '2027-03-08', trucksReserved: 1 }], invites: { active: 1, changes: 0, shouldCancel: false } };
    expect(jobStatus(past).next.kind).toBe('hours');
    expect(jobStatus({ ...past, days: [{ ...past.days[0], actualTime: [{ minutes: 120, rateCents: 10000 }] }] }).next.kind).toBe('create_invoice');
    expect(jobStatus({ ...past, days: [{ ...past.days[0], timeDecision: 'no_time' }] }).next.kind).toBe('create_invoice');
    const pending = jobStatus({ ...past, refundPending: true });
    expect(pending.payment).toMatchObject({ tone: 'red', label: 'Refund pending verification' });
    expect(pending.next.kind).toBe('none');
  });

  it('a revised invite due and a bounced email are flagged', () => {
    expect(jobStatus({ ...base, stage: 'booked', invites: { active: 1, changes: 1, shouldCancel: false } }).notified.label).toBe('Revised invite due');
    expect(jobStatus({ ...base, emails: [{ kind: 'estimate', status: 'bounced', createdAt: new Date() }] }).notified).toMatchObject({ tone: 'red', label: 'Estimate bounced' });
  });
});
