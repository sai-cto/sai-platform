/**
 * Crew instructions (managers, Dec 2026): the message a manager sends the movers before a move,
 * drafted from the work request in the managers' own style. The manager edits the draft (what
 * loads first, heavy items, tools to bring, where the truck is) and copies it into a text.
 * Plain text only: it is pasted into a phone message, never rendered as HTML.
 */
import { formatDay, formatPhone } from '@/ui/format';
import { addDays } from './rules';

export type CrewInstructionsInput = {
  /** The first move day ("yyyy-mm-dd"), or null when no date is set yet. */
  moveDate: string | null;
  /** Today in the business's time zone ("yyyy-mm-dd"). */
  today: string;
  arrivalWindow: string | null;
  crewSize: number;
  trucks: number;
  truckSize: string;
  ownTruck: boolean;
  originAddress: string | null;
  extraStops: string[];
  destinationAddress: string | null;
  customerName: string;
  customerPhone: string | null;
  scopeOfWork: string | null;
  customerComments: string | null;
};

/** Marks the lines the manager should fill in or delete before sending. */
export const FILL_IN = '[fill in]';

/** The sign-off: the message comes from the managers as a team, not from whoever opened it. */
export const CREW_SIGN_OFF = '- HHMC Managers';

function whichMove(moveDate: string | null, today: string): string {
  if (!moveDate) return 'the upcoming move';
  if (moveDate === today) return "today's move";
  if (moveDate === addDays(today, 1)) return "tomorrow's move";
  return `the move on ${formatDay(moveDate)}`;
}

/** An address on its own lines: "106 Village Circle, Apartment E, Ithaca, NY 14850" → street, then town. */
function addressLines(address: string | null): string {
  if (!address?.trim()) return FILL_IN;
  const parts = address.split(',').map((p) => p.trim()).filter(Boolean);
  // The town line is the last two parts ("Ithaca", "NY 14850"); everything before is the street.
  if (parts.length <= 2) return parts.join(', ');
  return `${parts.slice(0, -2).join(', ')}\n${parts.slice(-2).join(', ')}`;
}

function truckText(i: CrewInstructionsInput): string {
  if (i.ownTruck || i.trucks === 0) return 'No truck from us: the customer has their own truck (labor only).';
  const which = `${i.trucks > 1 ? `${i.trucks} × ` : 'the '}${i.truckSize} ft truck${i.trucks > 1 ? 's' : ''}`;
  return `Truck: ${which}. It is parked ${FILL_IN} (e.g. in the lot where we keep the trucks overnight). Moving blankets, bubble wrap and stretch wrap are in the back.`;
}

/** The draft message, ready to edit. */
export function crewInstructionsDraft(i: CrewInstructionsInput): string {
  const notes = [i.scopeOfWork, i.customerComments]
    .flatMap((t) => (t ?? '').split(/\r?\n/))
    .map((l) => l.trim())
    .filter(Boolean);
  const stops = i.extraStops.map((s) => s.trim()).filter(Boolean);
  const lines = [
    `Hey guys, here are the instructions for ${whichMove(i.moveDate, i.today)}.`,
    '',
    `Arrival time: ${i.arrivalWindow?.trim() || FILL_IN}`,
    `Crew: ${i.crewSize} movers`,
    '',
    'Pickup address:',
    addressLines(i.originAddress),
    '',
    `You'll be helping ${i.customerName} move. A few important things to know:`,
    ...(notes.length ? notes.map((n) => `- ${n}`) : []),
    `- ${FILL_IN} What loads first, heavy or fragile items, anything to take apart, tools to bring.`,
    '',
    truckText(i),
    '',
    ...(stops.length ? ['Stops on the way:', ...stops.map((s) => `- ${s}`), ''] : []),
    "Once everything is loaded, you'll head to the following address to unload:",
    'Destination:',
    addressLines(i.destinationAddress),
    '',
    `Customer: ${i.customerName}${i.customerPhone ? ` · ${formatPhone(i.customerPhone)}` : ''}`,
    '',
    "Please take extra care with the customer's belongings. If you have any questions or run into any issues during the move, reach out to me and we'll figure it out.",
    CREW_SIGN_OFF,
  ];
  return lines.join('\n');
}
