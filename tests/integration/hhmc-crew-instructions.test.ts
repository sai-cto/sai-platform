/**
 * Crew instructions (managers, Dec 2026): a draft message for the movers from the work request,
 * which a manager edits, saves with the job and copies into a text.
 */
import { describe, expect, it } from 'vitest';
import { withScope } from '@/core/db/scope';
import { crewInstructionsDraft, FILL_IN, type CrewInstructionsInput } from '@/modules/hhmc/crew-instructions';
import { P } from '@/modules/hhmc/permissions';
import { loadJob } from '@/modules/hhmc/services/common';
import { saveCrewInstructions } from '@/modules/hhmc/services/jobs';
import { gm, newJob } from './hhmc-helpers';

const base: CrewInstructionsInput = {
  moveDate: '2027-03-21',
  today: '2027-03-20',
  arrivalWindow: '1:30 PM',
  crewSize: 3,
  trucks: 1,
  truckSize: '26',
  ownTruck: false,
  originAddress: '106 Village Circle, Apartment E, Ithaca, NY 14850',
  extraStops: [],
  destinationAddress: '2230 N. Triphammer Road, Cottage 351, Ithaca, NY 14850',
  customerName: 'Pat Example',
  customerPhone: '6075550100',
  scopeOfWork: 'The wooden bench loads first.\n800 lb printing press: remove the wheel.',
  customerComments: null,
  managerName: 'Hana Manager',
};

describe('crew instructions draft', () => {
  it("follows the managers' message: tomorrow's move, arrival, addresses on their own lines, crew, truck, notes, sign-off", () => {
    const text = crewInstructionsDraft(base);
    expect(text).toMatch(/^Hey guys, here are the instructions for tomorrow's move\./);
    expect(text).toContain('Arrival time: 1:30 PM');
    expect(text).toContain('Crew: 3 movers');
    expect(text).toContain('Pickup address:\n106 Village Circle, Apartment E\nIthaca, NY 14850');
    expect(text).toContain('Destination:\n2230 N. Triphammer Road, Cottage 351\nIthaca, NY 14850');
    expect(text).toContain('- The wooden bench loads first.');
    expect(text).toContain('- 800 lb printing press: remove the wheel.');
    expect(text).toContain("Truck: the 26 ft truck.");
    expect(text).toContain('Customer: Pat Example · (607) 555-0100');
    expect(text.trim().endsWith('- Hana Manager')).toBe(true);
  });

  it('marks what the manager must fill in, and names the day when it is not today or tomorrow', () => {
    const text = crewInstructionsDraft({ ...base, moveDate: '2027-04-02', arrivalWindow: null, originAddress: null });
    expect(text).toMatch(/instructions for the move on Apr 2, 2027\./);
    expect(text).toContain(`Arrival time: ${FILL_IN}`);
    expect(text).toContain(`Pickup address:\n${FILL_IN}`);
    expect(crewInstructionsDraft({ ...base, moveDate: '2027-03-20' })).toMatch(/today's move/);
  });

  it('labor only says there is no truck from us; extra stops are listed', () => {
    const text = crewInstructionsDraft({ ...base, ownTruck: true, extraStops: ['5 Storage Way, Ithaca, NY'] });
    expect(text).toContain('No truck from us');
    expect(text).toContain('Stops on the way:\n- 5 Storage Way, Ithaca, NY');
  });
});

describe('saving crew instructions', () => {
  it('keeps the edited text with the job; saving it empty clears it', async () => {
    const ctx = await gm();
    const job = await newJob(ctx);
    await saveCrewInstructions(ctx, job.id, 'Hey guys,\r\nbring the dolly.  ');
    const saved = await withScope(ctx, P.jobsRead, (s) => loadJob(s, job.id));
    expect(saved.crewInstructions).toBe('Hey guys,\nbring the dolly.');
    await saveCrewInstructions(ctx, job.id, '   ');
    expect((await withScope(ctx, P.jobsRead, (s) => loadJob(s, job.id))).crewInstructions).toBeNull();
    await expect(saveCrewInstructions(ctx, job.id, 'x'.repeat(8001))).rejects.toThrow(/under 8000/);
  });
});
