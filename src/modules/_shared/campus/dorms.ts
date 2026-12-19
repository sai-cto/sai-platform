/**
 * Cornell's residence halls, grouped by the part of campus they stand in, and reading one out of
 * what a customer typed ("mews hall rm 312"). Only a sure match is used: anything else is left for
 * a person, with the customer's own words next to it. No database code (dorms.test.ts).
 */
export type CampusArea = 'North Campus' | 'West Campus' | 'South Campus and Collegetown' | 'Other address';
export const AREAS: CampusArea[] = ['North Campus', 'West Campus', 'South Campus and Collegetown', 'Other address'];

type Dorm = { name: string; area: CampusArea; test: RegExp };
const north = (name: string, test: RegExp): Dorm => ({ name, area: 'North Campus', test });
const west = (name: string, test: RegExp): Dorm => ({ name, area: 'West Campus', test });
const south = (name: string, test: RegExp): Dorm => ({ name, area: 'South Campus and Collegetown', test });

// Longer names first where one contains another ("Boldt Tower" before "Boldt Hall").
// prettier-ignore
const DORMS: Dorm[] = [
  north('Akwe:kon', /\bakwe:?\s?kon\b/i),
  north('Balch Hall', /\bbalch(\s+hall)?\b/i),
  north('Barbara McClintock Hall', /\b(barbara\s+)?mcclintock(\s+hall)?\b/i),
  north('Clara Dickson Hall', /\b(clara\s+)?dickson(\s+hall)?\b/i),
  north('Court-Kay-Bauer Hall', /\b(court[\s-]+kay[\s-]+bauer|ckb|court(\s+residence)?\s+hall|kay\s+hall|bauer\s+hall)(\s+hall)?\b/i),
  north('Ganędagǫ: Hall', /\bgan[eę]dag[oǫ]:?(\s+hall)?/i),
  north('High Rise 5', /\bhigh\s*rise\s*(#\s*)?5\b|\bhr\s?5\b/i),
  north('Holland International Living Center', /\b(holland(\s+international)?(\s+living)?(\s+center)?|hilc)\b(\s*\/?\s*low\s*rise\s*8\b)?|\blow\s*rise\s*(#\s*)?8\b/i),
  north('Hu Shih Hall', /\bhu\s+shih(\s+hall)?\b/i),
  north('Jameson Hall', /\bjameson(\s+hall)?\b/i),
  north('Just About Music', /\bjust\s+about\s+music\b/i),
  north('Latino Living Center', /\blatin[oax@]\s+living\s+center\b/i),
  north('Low Rise 6', /\blow\s*rise\s*(#\s*)?6\b|\blr\s?6\b/i),
  north('Low Rise 7', /\blow\s*rise\s*(#\s*)?7\b|\blr\s?7\b/i),
  north('Low Rise 9', /\blow\s*rise\s*(#\s*)?9\b|\blr\s?9\b/i),
  north('Mary Donlon Hall', /\b(mary\s+)?donlon(\s+hall)?\b/i),
  north('Mews Hall', /\bmews(\s+hall)?\b/i),
  north('Multicultural Living Learning Unit', /\b(multicultural\s+living\s+learning\s+unit|mcllu)\b/i),
  north('Risley Residential College', /\b(prudence\s+)?risley(\s+(residential\s+college|hall))?\b/i),
  north('Ruth Bader Ginsburg Hall', /\b((ruth\s+)?bader\s+ginsburg|ginsburg|rbg)(\s+hall)?\b/i),
  north('Toni Morrison Hall', /\b(toni\s+)?morrison(\s+hall)?\b/i),
  north('Townhouse Community', /\btown\s?houses?(\s+community)?\b|\btwhs\b/i),
  north('Ujamaa', /\bujamaa(\s+residential\s+college)?\b/i),
  west('Alice Cook House', /\b(alice\s+)?cook\s+house\b|\balice\s+cook\b/i),
  west('Carl Becker House', /\b(carl\s+)?becker(\s+house)?\b/i),
  west('Flora Rose House', /\b(flora\s+)?rose\s+house\b|\bflora\s+rose\b/i),
  west('Hans Bethe House', /\b(hans\s+)?bethe(\s+house)?\b/i),
  west('William Keeton House', /\b(william\s+)?keeton(\s+house)?\b/i),
  west('Baker Tower', /\bbaker\s+tower\b/i),
  west('North Baker Hall', /\bnorth\s+baker(\s+hall)?\b/i),
  west('South Baker Hall', /\bsouth\s+baker(\s+hall)?\b/i),
  west('Boldt Tower', /\bboldt\s+tower\b/i),
  west('Boldt Hall', /\bboldt(\s+hall)?\b/i),
  west('Founders Hall', /\bfounders(\s+hall)?\b/i),
  west('Lyon Hall', /\blyon(\s+hall)?\b/i),
  west('McFaddin Hall', /\bmc\s?faddin(\s+hall)?\b/i),
  west('Mennen Hall', /\bmennen(\s+hall)?\b/i),
  south('Cascadilla Hall', /\bcascadilla\s+hall\b|\bcascadilla$/i),
  south('Schuyler House', /\bschuyler(\s+house)?\b/i),
  south('Sheldon Court', /\bsheldon(\s+court)?\b/i),
  south('112 Edgemoor', /\b(112\s+)?edgemoor(\s+(lane|ln))?\b/i),
];

export const DORM_NAMES: string[] = DORMS.map((d) => d.name).sort((a, b) => a.localeCompare(b));
const AREA_OF = new Map(DORMS.map((d) => [d.name.toLowerCase(), d.area]));

/** The part of campus a building stands in. Anything not on the list is "Other address". */
export const areaOf = (building: string | null | undefined): CampusArea => AREA_OF.get((building ?? '').trim().toLowerCase()) ?? 'Other address';

const ROOM = String.raw`([A-Za-z]?\d{1,4}[A-Za-z]?(?:-\d{1,3}|-?[A-Za-z])?)`;
const LABELLED_ROOM = new RegExp(String.raw`(?:\b(?:room|rm|apartment|apt|unit|suite|ste)\b\.?\s*#?\s*|#\s*)${ROOM}\b`, 'i');
const ONLY_ROOM = new RegExp(`^${ROOM}$`, 'i');

const tidy = (text: string): string => text.replace(/[\s,.;:()-]+/g, ' ').trim();

/** A room number in words: one that is labelled ("rm 312", "#312"), or that is all there is ("312"). */
export function readRoom(text: string | null | undefined): string | null {
  const value = (text ?? '').trim();
  const found = LABELLED_ROOM.exec(value)?.[1] ?? ONLY_ROOM.exec(tidy(value).replace(/\s/g, ''))?.[1];
  return found ? found.toUpperCase() : null;
}

/** The hall named in some text, or null. A text that names two different halls is nobody's guess to make. */
export function readDorm(text: string | null | undefined): string | null {
  const value = (text ?? '').trim();
  if (!value) return null;
  const exact = DORM_NAMES.find((name) => name.toLowerCase() === value.toLowerCase());
  if (exact) return exact;
  let rest = value;
  const found: string[] = [];
  for (const dorm of DORMS) {
    if (!dorm.test.test(rest)) continue;
    found.push(dorm.name);
    rest = rest.replace(dorm.test, ' ');
  }
  return found.length === 1 ? found[0] : null;
}

const withoutDorm = (text: string, dorm: string): string => text.replace(DORMS.find((d) => d.name === dorm)!.test, ' ');

export type Place = { building: string | null; room: string | null };

/** The hall and room in an address's lines, as far as they are certain. */
export function readPlace(lines: (string | null | undefined)[]): Place {
  const given = lines.map((line) => line?.trim() ?? '').filter(Boolean);
  const building = readDorm(given.join(', '));
  const rests = building ? given.map((line) => withoutDorm(line, building)) : given;
  // Without a hall, a lone number could be a street number, so only a labelled room counts.
  const room = rests.map((line) => (building ? readRoom(line) : (LABELLED_ROOM.exec(line)?.[1]?.toUpperCase() ?? null))).find(Boolean) ?? null;
  return { building, room };
}

/** Rooms in walking order: "2", "10", "B12". */
export const byRoom = (a: { room: string | null }, b: { room: string | null }): number => (a.room ?? '').localeCompare(b.room ?? '', 'en', { numeric: true });
