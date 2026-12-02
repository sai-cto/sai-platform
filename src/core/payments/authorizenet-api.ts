/**
 * The Authorize.net JSON API: credentials, endpoint and one request function. Nothing else in the
 * platform talks to Authorize.net directly; authorizenet-gateway.ts turns these calls into what
 * the business code needs.
 *
 * Two accounts, kept apart:
 * - "sandbox": Authorize.net's test system (apitest.authorize.net). No real money, ever.
 * - "production": the real merchant account Hired Hands already uses (Movegistics charges cards
 *   through it too). Used only when AUTHORIZENET_LIVE_ENABLED=true, which the CTO turns on.
 *
 * The keys come from the environment (AWS Secrets Manager on the hosted site), are never stored
 * in the database or the repository, and are never logged or shown.
 */

export type AnetAccount = 'sandbox' | 'production';

export type AnetCredentials = { apiLoginId: string; transactionKey: string; signatureKey: string };

const ENDPOINTS: Record<AnetAccount, string> = {
  sandbox: 'https://apitest.authorize.net/xml/v1/request.api',
  production: 'https://api.authorize.net/xml/v1/request.api',
};

/** Accept.js hosted payment form (the card number is typed into Authorize.net's own frame). */
export const ACCEPT_UI_SCRIPT: Record<AnetAccount, string> = {
  sandbox: 'https://jstest.authorize.net/v3/AcceptUI.js',
  production: 'https://js.authorize.net/v3/AcceptUI.js',
};

const PREFIX: Record<AnetAccount, string> = { sandbox: 'AUTHORIZENET_SANDBOX', production: 'AUTHORIZENET_LIVE' };

/** The account's keys, or null when they are not all set (or not well-formed). */
export function anetCredentials(account: AnetAccount): AnetCredentials | null {
  const p = PREFIX[account];
  const apiLoginId = (process.env[`${p}_API_LOGIN_ID`] ?? '').trim();
  const transactionKey = (process.env[`${p}_TRANSACTION_KEY`] ?? '').trim();
  const signatureKey = (process.env[`${p}_SIGNATURE_KEY`] ?? '').trim();
  if (!/^[A-Za-z0-9]{6,25}$/.test(apiLoginId)) return null;
  if (!/^[A-Za-z0-9]{16}$/.test(transactionKey)) return null;
  if (!/^[0-9A-Fa-f]{128}$/.test(signatureKey)) return null;
  return { apiLoginId, transactionKey, signatureKey };
}

/** True only when the CTO has switched the console to the real Authorize.net account. */
export function liveAccountEnabled(): boolean {
  return process.env.AUTHORIZENET_LIVE_ENABLED === 'true' && anetCredentials('production') !== null;
}

/**
 * Which Authorize.net account a console mode charges through, or null for none.
 * - Test mode (sandbox): ALWAYS the Authorize.net sandbox. It can never reach real money.
 * - Live mode: the real account once enabled; until then the sandbox too (the pilot).
 */
export function accountFor(environment: 'live' | 'sandbox'): AnetAccount | null {
  if (process.env.PAYMENT_PROVIDER !== 'authorizenet') return null;
  if (environment === 'live' && liveAccountEnabled()) return 'production';
  return anetCredentials('sandbox') ? 'sandbox' : null;
}

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

let fetcher: Fetch | undefined;

/** Tests pass a fake Authorize.net; `undefined` goes back to the network. */
export function setAnetFetch(fake: Fetch | undefined): void {
  fetcher = fake;
}

export class AnetUnreachableError extends Error {}

export type AnetMessages = { resultCode: 'Ok' | 'Error'; message: { code: string; text: string }[] };
export type AnetResponse = Record<string, unknown> & { messages: AnetMessages; refId?: string };

const TIMEOUT_MS = 30_000;

/**
 * Sends one request (e.g. "createTransactionRequest") and returns the parsed answer. Throws
 * AnetUnreachableError when Authorize.net cannot be reached or answers with something unreadable;
 * an answer with resultCode "Error" is returned (the caller decides what it means).
 */
export async function anetRequest(account: AnetAccount, requestName: string, body: Record<string, unknown>): Promise<AnetResponse> {
  const credentials = anetCredentials(account);
  if (!credentials) throw new AnetUnreachableError(`The Authorize.net ${account} keys are not set.`);
  const payload = JSON.stringify({ [requestName]: { merchantAuthentication: { name: credentials.apiLoginId, transactionKey: credentials.transactionKey }, ...body } });
  let text: string;
  try {
    const response = await (fetcher ?? (fetch as unknown as Fetch))(ENDPOINTS[account], {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new AnetUnreachableError(`Authorize.net answered HTTP ${response.status}.`);
    text = await response.text();
  } catch (error) {
    if (error instanceof AnetUnreachableError) throw error;
    throw new AnetUnreachableError(`Authorize.net could not be reached (${error instanceof Error ? error.name : 'error'}).`);
  }
  try {
    // Authorize.net starts its JSON with a byte-order mark.
    const parsed = JSON.parse(text.replace(/^﻿/, '')) as AnetResponse;
    if (!parsed?.messages?.resultCode) throw new Error('no messages');
    return parsed;
  } catch {
    throw new AnetUnreachableError('Authorize.net answered with something unreadable.');
  }
}

/** The first message's code and text, for logs and decisions (never contains card data). */
export function firstMessage(response: AnetResponse): { code: string; text: string } {
  return response.messages.message?.[0] ?? { code: '', text: '' };
}
