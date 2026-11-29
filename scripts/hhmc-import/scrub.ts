/**
 * Payment card details never enter our database (docs/DECISIONS.md PAY-10). Movegistics let
 * people type them into free-text notes, so every cell of every export is passed through here
 * before anything else reads it.
 *
 * Two rules, both replacing the digits with a plain label:
 *   1. number + expiry + security code ("4242 4242 4242 4242, 4/29 Pat Example, 123"): the same
 *      pattern as the database function hhmc_redact_card_details (migration 0019);
 *   2. any other card number on its own: 15 or 16 digits, grouped or not, that pass the card
 *      check-digit test (Luhn). A cell that is ONLY digits is left alone (it is an id).
 */
export const CARD_NUMBER_REMOVED = '[card number removed]';
export const EXPIRY_REMOVED = '[expiry removed]';
export const SECURITY_CODE_REMOVED = '[security code removed]';

const CARD_WITH_EXPIRY_AND_CODE = /(?:\d{4}[ -]){3}\d{4}(,? )\d{1,2}\/\d{2,4}((?: [^,0-9]{0,40})?,? ?)\d{3,4}(?!\d)/g;
/** 16 digits as 4-4-4-4, 15 as 4-6-5 (American Express), or either with no separators. */
const CARD_NUMBER = /(?<!\d)(?:(?:\d{4}[ -]){3}\d{4}|\d{4}[ -]\d{6}[ -]\d{5}|\d{15,16})(?!\d)/g;

/** The check-digit test every real card number passes. */
export function passesLuhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    const n = Number(digits[digits.length - 1 - i]);
    const doubled = i % 2 === 1 ? n * 2 : n;
    sum += doubled > 9 ? doubled - 9 : doubled;
  }
  return sum % 10 === 0;
}

/** The text with any card number, expiry and security code replaced by labels. */
export function scrubCardDetails(text: string): string {
  if (!/\d{4}/.test(text) || /^\d+$/.test(text)) return text;
  return text
    .replace(CARD_WITH_EXPIRY_AND_CODE, `${CARD_NUMBER_REMOVED}$1${EXPIRY_REMOVED}$2${SECURITY_CODE_REMOVED}`)
    .replace(CARD_NUMBER, (match) => (passesLuhn(match.replace(/\D/g, '')) ? CARD_NUMBER_REMOVED : match));
}
