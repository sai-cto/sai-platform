/**
 * SETTINGS, as a section of the app: how SAI Labs works (the thresholds in force, what the
 * monitors do and do not do, the no-secrets rule), next to the console's Business settings and
 * People and access, where the numbers are changed.
 */
import { redirect } from 'next/navigation';
import type { PortalPageProps } from '@/core/modules/contract';
import { adminSettingsLinks } from '@/core/modules/portal';
import { Badge } from '@/ui/badge';
import { Card, PageHeader } from '@/ui/layout';
import { SectionAreasNav } from '@/ui/section-nav';
import { MONITOR_KINDS } from '../rules';
import { loadSettings, settingsFields } from '../settings';
import { Fact, Facts } from './parts';

export const SETTINGS_AREAS = [{ key: 'how-it-works', label: 'How SAI Labs works' }];

export async function SettingsPage({ ctx, basePath, searchParams }: PortalPageProps) {
  if (searchParams.area && searchParams.area !== 'how-it-works') redirect(`${basePath}/settings`);
  const settings = await loadSettings(ctx);
  const live = ctx.environment === 'live';
  const value = (key: string) => {
    const v = settings[key as keyof typeof settings];
    return typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v);
  };
  return (
    <>
      <PageHeader title="Settings" />
      <SectionAreasNav label="Settings areas" links={[...SETTINGS_AREAS.map((a) => ({ label: a.label, href: `${basePath}/settings?area=${a.key}`, active: true })), ...adminSettingsLinks(ctx).map((l) => ({ label: l.label, href: l.href, active: false }))]} />
      <div className="space-y-4">
        <Card title="No secrets in the console" tone="emerald">
          <div className="space-y-2 text-sm text-zinc-700">
            <p>Passwords, API keys, tokens and private keys stay in our Dashlane. The Vault records which Dashlane item holds a login, who can open it and when it was last rotated.</p>
            <p>Every field in SAI Labs is checked as it is saved. Text that looks like a known key format (cloud, payment, code-hosting, chat and AI providers, private keys, tokens in links), a labelled password, or a long random string is refused, and the refusal never repeats what was typed.</p>
          </div>
        </Card>
        <Card title="Monitors" tone="sky">
          <div className="space-y-3 text-sm text-zinc-700">
            <p className="flex flex-wrap items-center gap-2">
              <Badge tone={live && settings.monitorsOn ? 'green' : 'amber'}>{!live ? 'Test mode: not run' : settings.monitorsOn ? 'Running every 15 minutes' : 'Switched off'}</Badge>
              <span>Read-only: they open pages and look up public DNS and registry records. They never log in, change anything or email anyone.</span>
            </p>
            <ul className="list-disc space-y-1 pl-5">
              {MONITOR_KINDS.map((k) => <li key={k.key}><strong>{k.label}.</strong> {k.help}</li>)}
            </ul>
            <p>Only public addresses are checked: private, loopback and cloud metadata addresses are refused, and pages are read on ports 80 and 443 only.</p>
          </div>
        </Card>
        <Card title="Thresholds in force" description="Change them under Business settings." tone="violet">
          <Facts>
            {settingsFields.map((f) => <Fact key={f.key} label={f.label}>{value(f.key)}</Fact>)}
          </Facts>
        </Card>
        <Card title="Money" tone="neutral">
          <p className="text-sm text-zinc-700">Invoices are records. Marking one sent, paid or void changes only the console; nothing is charged, emailed or sent to a billing tool. Paid invoices count towards SAI Labs’ revenue on the executive dashboard on the day they were paid in full.</p>
        </Card>
      </div>
    </>
  );
}
