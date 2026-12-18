/**
 * Billing address rules for a new card, as on the old website (BRSS_BillingAddress): the country must
 * be one from the list; in the United States the state is required and must be a US state (a code like
 * "NY" is fine); outside it, a US state is refused as a mismatch.
 */
export const UNITED_STATES = 'United States';

const US_STATE_CODES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado',
  CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii',
  ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky',
  LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota',
  MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire',
  NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio',
  OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', PR: 'Puerto Rico', RI: 'Rhode Island', SC: 'South Carolina',
  SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia',
  WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', AA: 'Armed Forces Americas', AE: 'Armed Forces Europe',
  AP: 'Armed Forces Pacific',
};
export const BILLING_STATES = [...new Set(Object.values(US_STATE_CODES))].sort();

/** English country names, the United States first. */
export const COUNTRIES = [
  'United States', 'Afghanistan', 'Åland Islands', 'Albania', 'Algeria', 'American Samoa', 'Andorra', 'Angola',
  'Anguilla', 'Antigua and Barbuda', 'Argentina', 'Armenia', 'Aruba', 'Australia', 'Austria', 'Azerbaijan',
  'Bahamas', 'Bahrain', 'Bangladesh', 'Barbados', 'Belarus', 'Belgium', 'Belize', 'Benin',
  'Bermuda', 'Bhutan', 'Bolivia', 'Bosnia and Herzegovina', 'Botswana', 'Brazil', 'British Virgin Islands', 'Brunei',
  'Bulgaria', 'Burkina Faso', 'Burundi', 'Cambodia', 'Cameroon', 'Canada', 'Cape Verde', 'Cayman Islands',
  'Central African Republic', 'Chad', 'Chile', 'China', 'Colombia', 'Comoros', 'Congo - Brazzaville', 'Congo - Kinshasa',
  'Costa Rica', 'Côte d’Ivoire', 'Croatia', 'Cuba', 'Curaçao', 'Cyprus', 'Czechia', 'Denmark',
  'Djibouti', 'Dominica', 'Dominican Republic', 'Ecuador', 'Egypt', 'El Salvador', 'Equatorial Guinea', 'Eritrea',
  'Estonia', 'Eswatini', 'Ethiopia', 'Fiji', 'Finland', 'France', 'French Guiana', 'French Polynesia',
  'Gabon', 'Gambia', 'Georgia', 'Germany', 'Ghana', 'Gibraltar', 'Greece', 'Greenland',
  'Grenada', 'Guadeloupe', 'Guam', 'Guatemala', 'Guernsey', 'Guinea', 'Guinea-Bissau', 'Guyana',
  'Haiti', 'Honduras', 'Hong Kong', 'Hungary', 'Iceland', 'India', 'Indonesia', 'Iran',
  'Iraq', 'Ireland', 'Isle of Man', 'Israel', 'Italy', 'Jamaica', 'Japan', 'Jersey',
  'Jordan', 'Kazakhstan', 'Kenya', 'Kiribati', 'Kosovo', 'Kuwait', 'Kyrgyzstan', 'Laos',
  'Latvia', 'Lebanon', 'Lesotho', 'Liberia', 'Libya', 'Liechtenstein', 'Lithuania', 'Luxembourg',
  'Macao', 'Madagascar', 'Malawi', 'Malaysia', 'Maldives', 'Mali', 'Malta', 'Marshall Islands',
  'Martinique', 'Mauritania', 'Mauritius', 'Mexico', 'Micronesia', 'Moldova', 'Monaco', 'Mongolia',
  'Montenegro', 'Morocco', 'Mozambique', 'Myanmar', 'Namibia', 'Nepal', 'Netherlands', 'New Caledonia',
  'New Zealand', 'Nicaragua', 'Niger', 'Nigeria', 'North Macedonia', 'Norway', 'Oman', 'Pakistan',
  'Palau', 'Palestine', 'Panama', 'Papua New Guinea', 'Paraguay', 'Peru', 'Philippines', 'Poland',
  'Portugal', 'Qatar', 'Réunion', 'Romania', 'Russia', 'Rwanda', 'Samoa', 'San Marino',
  'São Tomé and Príncipe', 'Saudi Arabia', 'Senegal', 'Serbia', 'Seychelles', 'Sierra Leone', 'Singapore', 'Slovakia',
  'Slovenia', 'Solomon Islands', 'Somalia', 'South Africa', 'South Korea', 'South Sudan', 'Spain', 'Sri Lanka',
  'St. Kitts and Nevis', 'St. Lucia', 'St. Vincent and Grenadines', 'Sudan', 'Suriname', 'Sweden', 'Switzerland', 'Syria',
  'Taiwan', 'Tajikistan', 'Tanzania', 'Thailand', 'Timor-Leste', 'Togo', 'Tonga', 'Trinidad and Tobago',
  'Tunisia', 'Turkey', 'Turkmenistan', 'Turks and Caicos Islands', 'U.S. Virgin Islands', 'Uganda', 'Ukraine', 'United Arab Emirates',
  'United Kingdom', 'Uruguay', 'Uzbekistan', 'Vanuatu', 'Vatican City', 'Venezuela', 'Vietnam', 'Yemen',
  'Zambia', 'Zimbabwe',
];

/** Other ways people write a country, to the name in the list. */
const ALIASES: Record<string, string> = {
  'us': 'United States', 'usa': 'United States', 'u.s.': 'United States', 'u.s.a.': 'United States',
  'united states of america': 'United States', 'america': 'United States', 'uk': 'United Kingdom', 'great britain': 'United Kingdom',
  'england': 'United Kingdom', 'south korea': 'South Korea', 'korea': 'South Korea', 'czech republic': 'Czechia',
  'ivory coast': 'Côte d’Ivoire', "cote d'ivoire": 'Côte d’Ivoire', "côte d'ivoire": 'Côte d’Ivoire', 'türkiye': 'Turkey',
  'turkiye': 'Turkey', 'burma': 'Myanmar', 'myanmar (burma)': 'Myanmar', 'hong kong sar china': 'Hong Kong',
  'macao sar china': 'Macao', 'macau': 'Macao', 'swaziland': 'Eswatini', 'cabo verde': 'Cape Verde',
  'uae': 'United Arab Emirates', 'palestinian territories': 'Palestine', 'vatican': 'Vatican City', 'east timor': 'Timor-Leste',
  'macedonia': 'North Macedonia', 'puerto rico': 'United States',
};

const key = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
const countriesByKey = new Map([...COUNTRIES.map((name) => [key(name), name] as const), ...Object.entries(ALIASES)]);
const statesByKey = new Map(Object.entries(US_STATE_CODES).flatMap(([code, name]) => [[key(code), name] as const, [key(name), name] as const]));

/** The address with its country and state written as in the lists, and what is wrong with it. */
export function checkBilling(address: { country: string; state: string }): { country: string; state: string; errors: string[] } {
  const typed = { country: address.country.trim().replace(/\s+/g, ' '), state: address.state.trim().replace(/\s+/g, ' ') };
  if (!typed.country) return { ...typed, errors: ['Please enter the billing country.'] };
  const country = countriesByKey.get(key(typed.country));
  if (!country) return { ...typed, errors: [`"${typed.country}" is not a country we recognise. Please pick the billing country from the list.`] };
  const state = statesByKey.get(key(typed.state));
  if (country === UNITED_STATES) {
    if (!typed.state) return { country, state: '', errors: ['Please enter the billing state (for example New York).'] };
    if (!state) return { country, state: typed.state, errors: [`"${typed.state}" is not a US state. Please pick the billing state from the list.`] };
    return { country, state, errors: [] };
  }
  // A US state's full name with another country. Two-letter codes are left alone: "WA" is also
  // Western Australia.
  if (state && typed.state.length > 2) return { country, state: typed.state, errors: [`"${typed.state}" is a US state, but the billing country is ${country}. Please check the country and state.`] };
  return { country, state: typed.state, errors: [] };
}

/** The two-letter code the card processor wants for a US state; anything else as typed. */
export function stateCode(state: string): string {
  return Object.entries(US_STATE_CODES).find(([, name]) => name === state)?.[0] ?? state;
}

const regions = new Intl.DisplayNames(['en'], { type: 'region' });
/** ISO code of a country in the list, for the card processor; null when the names differ. */
export function countryCode(name: string): string | null {
  if (name === UNITED_STATES) return 'US';
  for (let a = 65; a <= 90; a += 1)
    for (let b = 65; b <= 90; b += 1) {
      const code = String.fromCharCode(a, b);
      if (regions.of(code) === name) return code;
    }
  return null;
}
