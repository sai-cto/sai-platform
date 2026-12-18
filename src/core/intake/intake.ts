/**
 * PUBLIC INTAKE: lets a website the business owns put one kind of record into the business
 * (a quote request becoming a lead) without anyone signing in. See docs/DECISIONS.md, WEB-1.
 *
 * The visitor is "Website (intake)": no user id, role "customer_link" (the platform's existing
 * "someone without an account" role), and exactly the permissions the module declared for this
 * intake (ModuleManifest.publicIntakes), module permissions only. The business and the
 * environment are chosen by the server (the route), never by anything the browser sends.
 */
import { eq } from 'drizzle-orm';
import { getDb } from '../db/client';
import { businessModules, businesses } from '../db/schema';
import { NotFoundError } from '../errors';
import type { PublicIntakeDef } from '../modules/contract';
import { getModule } from '../modules/registry';
import type { BusinessContext, Environment } from '../tenancy/context';

export async function runPublicIntake(input: {
  businessSlug: string;
  environment: Environment;
  key: string;
  body: unknown;
}): Promise<void> {
  const found = await findIntake(input.businessSlug, () => input.key);
  // A webhook is only ever run after its own check of the request (runWebhookIntake), and a
  // website form only through its own door (runFormIntake).
  if (found.intake.webhook || found.intake.form) throw new NotFoundError();
  await found.intake.run(contextFor(found.row, found.intake, input.environment, 'Website (intake)'), input.body);
}

/**
 * A provider's webhook (PublicIntakeDef.webhook), from /api/public/hooks/<business>/<hook>. Only
 * an intake that declares itself a webhook answers here; its own `read` checks the request (the
 * signature) before anything runs, and the environment is the one the module fixed. "refused"
 * means the request was not one the module accepts (400); a missing business, switched-off
 * module or unknown hook is "not found".
 */
export async function runWebhookIntake(input: { businessSlug: string; hook: string; payload: string; headers: Headers }): Promise<'done' | 'refused'> {
  const found = await findIntake(input.businessSlug, (moduleKey) => `${moduleKey}.${input.hook}`);
  const webhook = found.intake.webhook;
  if (!webhook) throw new NotFoundError();
  const body = webhook.read(input.payload, input.headers);
  if (body == null) return 'refused';
  await found.intake.run(contextFor(found.row, found.intake, webhook.environment, 'Webhook (intake)'), body);
  return 'done';
}

/**
 * A form on a business's website (PublicIntakeDef.form), from /api/public/forms/<business>/<form>.
 * `formDoor` says whether it is open and which sites may post to it: null (a plain "not found")
 * when the business, the module, the form or its switch is missing or off.
 */
export async function formDoor(businessSlug: string, form: string): Promise<{ environment: Environment; origins: string[] } | null> {
  const found = await findIntake(businessSlug, (moduleKey) => `${moduleKey}.${form}`).catch((error) => {
    if (error instanceof NotFoundError) return null;
    throw error;
  });
  const door = found?.intake.form;
  if (!door || found.intake.webhook) return null;
  const environment = door.environment();
  const origins = door.origins().map((o) => o.trim().replace(/\/$/, '')).filter(Boolean);
  return environment && origins.length > 0 ? { environment, origins } : null;
}

/** Runs a website form once the route has checked the door (formDoor) and the request. */
export async function runFormIntake(input: { businessSlug: string; form: string; body: unknown }): Promise<void> {
  const found = await findIntake(input.businessSlug, (moduleKey) => `${moduleKey}.${input.form}`);
  const environment = found.intake.form && !found.intake.webhook ? found.intake.form.environment() : null;
  if (!environment) throw new NotFoundError();
  await found.intake.run(contextFor(found.row, found.intake, environment, 'Website (intake)'), input.body);
}

type IntakeRow = Awaited<ReturnType<typeof businessRow>>;
type FoundIntake = { row: NonNullable<IntakeRow>; intake: PublicIntakeDef };

async function findIntake(businessSlug: string, keyOf: (moduleKey: string) => string): Promise<FoundIntake> {
  const row = await businessRow(businessSlug);
  // Anything missing or switched off is a plain "not found": nothing about the business leaks.
  if (!row || !row.enabled) throw new NotFoundError();
  const key = keyOf(row.moduleKey);
  const intake = getModule(row.moduleKey)?.publicIntakes?.find((i) => i.key === key);
  if (!intake) throw new NotFoundError();
  return { row, intake };
}

async function businessRow(businessSlug: string) {
  const [row] = await getDb()
    .select({
      id: businesses.id,
      slug: businesses.slug,
      code: businesses.code,
      name: businesses.name,
      timeZone: businesses.timeZone,
      accentColor: businesses.accentColor,
      description: businesses.description,
      moduleKey: businessModules.moduleKey,
      enabled: businessModules.enabled,
    })
    .from(businesses)
    .innerJoin(businessModules, eq(businessModules.businessId, businesses.id))
    .where(eq(businesses.slug, businessSlug))
    .limit(1);
  return row;
}

function contextFor(row: NonNullable<IntakeRow>, intake: PublicIntakeDef, environment: Environment, actorName: string): BusinessContext {
  return {
    kind: 'business',
    actor: { id: null, name: actorName, email: '', platformRole: null },
    role: 'customer_link',
    business: {
      id: row.id,
      slug: row.slug,
      code: row.code,
      name: row.name,
      timeZone: row.timeZone,
      accentColor: row.accentColor,
      description: row.description,
      moduleKey: row.moduleKey,
    },
    environment,
    permissions: new Set(intake.permissions),
  };
}
