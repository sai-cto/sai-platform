/** Signing in, beside the view from one of the apartments. */
import Image from 'next/image';
import { redirect } from 'next/navigation';
import { formatPhone, telHref } from '@/ui/format';
import { demoSignInOn, PORTAL_PATH } from '../config';
import { DEMO_PEOPLE } from '../demo-people';
import { currentSession, openPortal } from '../session';
import { Logo } from '../ui/shell';
import { DemoPeople, SignInForm } from '../ui/sign-in-form';

export async function SignInPage({ query }: { query: Record<string, string | undefined> }) {
  if (await currentSession()) redirect(PORTAL_PATH);
  const portal = await openPortal();
  const { officeEmail = '', officePhone = '' } = portal?.settings ?? {};
  return (
    <div className="grid min-h-dvh bg-r-paper font-r-body text-r-ink lg:grid-cols-[1fr_1.15fr]">
      <div className="relative h-44 overflow-hidden sm:h-64 lg:order-2 lg:h-auto">
        <Image src="/resident/view.jpg" alt="An apartment with red lamps over the kitchen island and the campus through the windows" fill priority unoptimized className="object-cover object-[52%_35%]" />
      </div>
      <main className="r-rise mx-auto flex w-full max-w-[440px] flex-col px-5 pt-8 pb-12 sm:px-8 lg:justify-center lg:py-16">
        <Logo className="mb-8 lg:mb-14" />
        {portal ? (
          <>
            <h1 className="mb-8 font-r-head text-[30px] leading-tight font-semibold tracking-[-0.015em] text-balance sm:text-[36px]">Rent, repairs and your lease in one place</h1>
            <SignInForm />
          </>
        ) : (
          <>
            <h1 className="font-r-head text-[30px] leading-tight font-semibold tracking-[-0.015em] text-balance">The resident portal isn’t open yet</h1>
            <p className="mt-4 text-[17px] text-r-ink-2">Until it is, pay your rent and ask for repairs the way you do now.</p>
          </>
        )}
        {officePhone || officeEmail ? (
          <p className="mt-10 text-sm text-r-ink-2">
            Can’t get in? {officePhone ? <a className="font-medium text-r-ink underline underline-offset-4" href={telHref(officePhone)}>{formatPhone(officePhone)}</a> : null}
            {officePhone && officeEmail ? ' or ' : null}
            {officeEmail ? <a className="font-medium text-r-ink underline underline-offset-4" href={`mailto:${officeEmail}`}>{officeEmail}</a> : null}
          </p>
        ) : null}
        {portal?.ctx.environment === 'sandbox' && !demoSignInOn() ? (
          <section className="mt-12 border-t border-r-line pt-6">
            <h2 className="mb-1 font-r-head text-[17px] font-semibold">{query.link === 'used' ? 'That link has been used or has expired' : 'This is the test version'}</h2>
            <p className="text-sm text-r-ink-2">Only made-up residents can sign in. If you work here, open it from the console: Real Estate, Test mode, Resident portal, Who can sign in.</p>
          </section>
        ) : null}
        {portal && demoSignInOn() ? (
          <section className="mt-12">
            <h2 className="mb-1 font-r-head text-[17px] font-semibold">Test residents</h2>
            <p className="mb-4 text-sm text-r-ink-2">Made-up people, on this computer only.</p>
            <DemoPeople people={DEMO_PEOPLE} />
          </section>
        ) : null}
      </main>
    </div>
  );
}
