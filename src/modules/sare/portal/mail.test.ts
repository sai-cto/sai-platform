import { describe, expect, it } from 'vitest';
import { mailSteps, residentMailbox } from './mail';

const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv;
const ready = { MICROSOFT_TENANT_ID: 't', SARE_MAIL_CLIENT_ID: 'a', SARE_MAIL_CLIENT_SECRET: 's', SARE_MAIL_FROM: 'office@example.org' };

describe('the Real Estate mailbox', () => {
  it('needs every setting, the address included', () => {
    expect(residentMailbox(env(ready))).toMatchObject({ from: 'office@example.org', tenantId: 't' });
    for (const name of Object.keys(ready)) expect(residentMailbox(env({ ...ready, [name]: ' ' }))).toBeNull();
  });
  it('is connected before residents are emailed: that is a second, separate step', () => {
    expect(mailSteps(env(ready)).map((s) => s.done)).toEqual([true, false]);
    expect(mailSteps(env({ ...ready, SARE_MAIL_RESIDENTS: 'true' })).map((s) => s.done)).toEqual([true, true]);
  });
});
