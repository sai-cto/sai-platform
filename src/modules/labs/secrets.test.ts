/**
 * The secret blocker. Every fake secret here is put together at run time from pieces, so this
 * file itself never holds anything shaped like a real key (and the repository's secret scan
 * stays quiet).
 */
import { describe, expect, test } from 'vitest';
import { findSecret, secretMessage } from './secrets';

const x = (n: number, c = 'X') => c.repeat(n);
const mixed = (n: number) => Array.from({ length: n }, (_, i) => 'aB3dE7gH9kLmNpQ2rS5tUvW8xYz'[i % 27]).join('');

describe('known key shapes are refused', () => {
  const cases: [string, string][] = [
    ['private key', `-----BEGIN ${'RSA PRIVATE'} KEY-----\nabc`],
    ['AWS', `the key is ${'AK' + 'IA'}${x(16)}`],
    ['Stripe', `${'sk' + '_live_'}${mixed(24)}`],
    ['GitHub', `${'gh' + 'p_'}${mixed(36)}`],
    ['GitLab', `${'glp' + 'at-'}${mixed(20)}`],
    ['Slack', `${'xo' + 'xb-'}${mixed(24)}`],
    ['Google API', `${'AI' + 'za'}${mixed(35)}`],
    ['OpenAI/Anthropic', `${'sk-' + 'ant-'}${mixed(30)}`],
    ['SendGrid', `${'SG' + '.'}${mixed(20)}.${mixed(20)}`],
    ['npm', `${'np' + 'm_'}${mixed(36)}`],
    ['JWT', `${'ey' + 'J'}${mixed(12)}.${'ey' + 'J'}${mixed(12)}.${mixed(12)}`],
    ['login in a link', `https://admin:${mixed(8)}@example.com/`],
    ['token in a link', `https://example.com/hook?token=${mixed(12)}`],
  ];
  test.each(cases)('%s', (_name, text) => {
    expect(findSecret(text)).not.toBeNull();
  });
});

describe('passwords typed after a label', () => {
  test.each(['password: Hunter2!', 'Password = correcthorsebattery', 'API key: 9f8e7d6c5b', 'recovery codes - 1234-5678', 'pwd is Tr0ub4dor'])('%s', (text) => {
    expect(findSecret(text)).not.toBeNull();
  });
  test.each(['Password: in Dashlane, "Bakery · Hosting"', 'password is shared with the owner', 'API key: see Dashlane', 'Token: rotated in March', 'pin: n/a'])('a pointer is fine: %s', (text) => {
    expect(findSecret(text)).toBeNull();
  });
});

describe('long random strings', () => {
  test('a generated password or key is refused', () => {
    expect(findSecret(`use ${mixed(10)}!${mixed(18)}`)).not.toBeNull();
  });
  test('but not when randomness checks are off (published DNS values)', () => {
    expect(findSecret(`v=DKIM1; k=rsa; p=${mixed(40)}`, { randomness: false })).toBeNull();
  });
  test('known shapes are still refused with randomness off', () => {
    expect(findSecret(`${'AK' + 'IA'}${x(16)}`, { randomness: false })).not.toBeNull();
  });
});

describe('ordinary text is fine', () => {
  test.each([
    'Moved the image hosting to the CDN; pages load in half the time.',
    'https://example.com/blog/how-we-set-up-two-factor-authentication-for-everyone',
    'commit 3f2a9c1b7d4e5f60718293a4b5c6d7e8f9012345',
    '550e8400-e29b-41d4-a716-446655440000',
    'Dashlane item "Robotics · Workspace admin" in the Clients collection',
    'console.example.com runs on the cloud account; backups nightly',
    'task-management-dashboard-for-the-student-association',
    '',
  ])('%s', (text) => {
    expect(findSecret(text)).toBeNull();
  });
});

test('the message never repeats the secret', () => {
  const secret = `${'gh' + 'p_'}${mixed(36)}`;
  const reason = findSecret(`token ${secret}`);
  expect(reason).not.toBeNull();
  const message = secretMessage('The README', reason ?? '');
  expect(message).not.toContain(secret);
  expect(message).toContain('Dashlane');
});

test('hostnames with digits are not mistaken for keys', () => {
  expect(findSecret('watch1765966123456.example.com')).toBeNull();
  expect(findSecret('app2-staging-1765966123.client-site.example.co.uk')).toBeNull();
});

test('a short "pw:" label counts too', () => {
  expect(findSecret('pw: Tr0ub4dor&3')).not.toBeNull();
  expect(findSecret('pw: in Dashlane')).toBeNull();
});
