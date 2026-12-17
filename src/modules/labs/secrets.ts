/**
 * THE SECRET BLOCKER. SAI Labs never stores a client's password, API key, token or private key:
 * they live in SAI's Dashlane, and the console only says where (labs_vault_refs).
 *
 * Every text a person types into this module passes findSecret() before it is saved. A save that
 * contains something that looks like a secret is refused, with a message that never repeats it.
 * Refusing BEFORE the save matters: the activity log keeps every change forever and cannot be
 * edited, so a secret that got in once could never be taken out.
 *
 * It is a net, not a guarantee: it catches the shapes secrets usually have (known key prefixes,
 * private keys, "password: …", credentials in a link, long random strings). Tested in
 * secrets.test.ts. The known prefixes extend those of scripts/secret-scan.sh.
 */

/** Shapes of real credentials, by provider. Each is a reason shown to the person. */
const KNOWN: { reason: string; pattern: RegExp }[] = [
  { reason: 'a private key', pattern: /-----BEGIN ([A-Z0-9]+ )*PRIVATE KEY-----|-----BEGIN PGP PRIVATE KEY BLOCK-----|PuTTY-User-Key-File/ },
  { reason: 'an AWS access key', pattern: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { reason: 'a Stripe key', pattern: /\b(sk|rk|pk)_(live|test)_[0-9A-Za-z]{10,}|\bwhsec_[0-9A-Za-z]{8,}/ },
  { reason: 'a GitHub token', pattern: /\b(ghp|gho|ghu|ghs|ghr)_[0-9A-Za-z]{30,}|\bgithub_pat_[0-9A-Za-z_]{30,}/ },
  { reason: 'a GitLab token', pattern: /\bglpat-[0-9A-Za-z_-]{20,}/ },
  { reason: 'a Slack token or webhook', pattern: /\bxox[abposr]-[0-9A-Za-z-]{10,}|hooks\.slack\.com\/services\/[A-Z0-9]+\/[A-Z0-9]+\/[0-9A-Za-z]+/ },
  { reason: 'a Discord webhook', pattern: /discord(app)?\.com\/api\/webhooks\/\d+\/[0-9A-Za-z_-]{20,}/ },
  { reason: 'a Google API key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { reason: 'a Google OAuth secret', pattern: /\bGOCSPX-[0-9A-Za-z_-]{20,}/ },
  { reason: 'an OpenAI or Anthropic key', pattern: /\bsk-(ant-|proj-)?[0-9A-Za-z_-]{20,}/ },
  { reason: 'a SendGrid key', pattern: /\bSG\.[0-9A-Za-z_-]{16,}\.[0-9A-Za-z_-]{16,}/ },
  { reason: 'a Shopify token', pattern: /\bshp(at|ss|ca|pa)_[0-9a-fA-F]{20,}/ },
  { reason: 'an npm token', pattern: /\bnpm_[0-9A-Za-z]{30,}/ },
  { reason: 'a Twilio key', pattern: /\bSK[0-9a-f]{32}\b/ },
  { reason: 'a Mailgun key', pattern: /\bkey-[0-9a-f]{32}\b/ },
  { reason: 'a Salesforce session', pattern: /\b00D[0-9A-Za-z]{12,15}![0-9A-Za-z._]{20,}/ },
  { reason: 'a signed token (JWT)', pattern: /\beyJ[0-9A-Za-z_-]{8,}\.eyJ[0-9A-Za-z_-]{8,}\.[0-9A-Za-z_-]{8,}/ },
  { reason: 'a login inside a link', pattern: /\b[a-z][a-z0-9+.-]*:\/\/[^\s/@:]+:[^\s/@]+@/i },
  { reason: 'a key or token in a link', pattern: /[?&](access_token|api_?key|apikey|auth|key|password|pass|pwd|secret|sig|signature|token|client_secret)=[^&\s]{6,}/i },
];

/** Words that may follow "password:" without being one ("password: in Dashlane"). */
const SAFE_AFTER_LABEL = /^(in|see|on|at|from|via|stored|saved|kept|ask|n\/a|na|none|unknown|tbd|dashlane|the|our|their|reset|shared|same|changed|rotated|was|is|has|not|managed|handled|owned)\b/i;
const LABELLED = /\b(passwords?|passwd|pwd|pw|passcode|pass ?phrase|pin|api[ _-]?key|api[ _-]?secret|secret(?:[ _-]?key)?|client[ _-]?secret|access[ _-]?key|private[ _-]?key|auth[ _-]?token|access[ _-]?token|bearer|token|recovery[ _-]?codes?|backup[ _-]?codes?|2fa[ _-]?codes?|totp[ _-]?(?:seed|secret))\b\s*(?:is|was|=|:|-|→)\s*["'`]?([^\s"'`,;]+)/gi;

/** Bits of surprise per character: random keys are high, words and ids are low. */
function entropy(text: string): number {
  const counts = new Map<string, number>();
  for (const ch of text) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) {
    const p = n / text.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

/**
 * A long, random-looking run of letters, digits and symbols: what an API key or a generated
 * password looks like. Hex ids up to 40 characters (commit hashes), UUIDs and anything inside a
 * plain link's path are left alone.
 */
function randomLooking(text: string): boolean {
  const withoutLinks = text.replace(/\bhttps?:\/\/[^\s?#]+/gi, ' ');
  for (const token of withoutLinks.split(/[\s"'`<>()[\]{},;]+/)) {
    const run = token.replace(/^[^0-9A-Za-z]+|[^0-9A-Za-z=]+$/g, '');
    if (run.length < 24) continue;
    if (/^[0-9a-f]{1,40}$/i.test(run) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(run)) continue;
    if (/^[a-z-]+$/i.test(run) || /^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(run)) continue; // words, hostnames (digits allowed; the ending is letters)
    const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^0-9A-Za-z]/].filter((re) => re.test(run)).length;
    if (classes >= 3 && entropy(run) >= 4) return true;
  }
  return false;
}

/** Text after a "password:"-style label that looks like the real thing, not a pointer to it. */
function labelledValue(text: string): boolean {
  for (const match of text.matchAll(LABELLED)) {
    const value = match[2];
    const after = text.slice((match.index ?? 0) + match[0].length - value.length);
    if (SAFE_AFTER_LABEL.test(after)) continue;
    if (value.length < 4) continue;
    if (/[0-9]/.test(value) || /[^0-9A-Za-z]/.test(value) || value.length >= 10) return true;
  }
  return false;
}

export type SecretCheck = {
  /**
   * Off for values that are public by nature (expected DNS records: a DKIM public key or a site
   * verification code is long and random but published to the world). Known key shapes and
   * private keys are still refused.
   */
  randomness?: boolean;
};

/** Why this text looks like it holds a secret, or null when it does not. Never returns the secret. */
export function findSecret(text: string | null | undefined, options: SecretCheck = {}): string | null {
  if (!text) return null;
  for (const { reason, pattern } of KNOWN) if (pattern.test(text)) return reason;
  if (labelledValue(text)) return 'a password or key typed after its label';
  if (options.randomness !== false && randomLooking(text)) return 'a long random string, like a key or generated password';
  return null;
}

/** The message a person sees: what it looked like, and what to do instead. */
export const secretMessage = (where: string, reason: string): string =>
  `${where} looks like it contains ${reason}. Logins and keys are never stored in the console: keep it in Dashlane and add a Dashlane reference that says where it is.`;
