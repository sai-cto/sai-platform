/**
 * THE MODULE CONTRACT. A business module is a folder under src/modules/<key>/ that exports
 * one ModuleManifest. The console, data browser, importer, permissions, sandbox and
 * dashboards are all driven by manifests; none of them contain business names.
 *
 * How to write one: docs/MODULE_GUIDE.md.
 */
import type { SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { ReactNode } from 'react';
import type { z } from 'zod';
import type { Scope } from '../db/scope';
import type { ProviderEvent } from '../payments/authorizenet-gateway';
import type { TenantTable } from '../records/types';
import type { BusinessContext, Environment } from '../tenancy/context';

/** A permission the module defines, e.g. { key: '<module>.orders.read', kind: 'read' }. */
export type PermissionDef = {
  /** Must start with "<module key>." */
  key: string;
  label: string;
  kind: 'read' | 'write';
  /** Switched on automatically when a business_admin adds a new staff member. */
  defaultForStaff: boolean;
};

/**
 * Money a module records in a table of its own instead of the platform's payments table: records
 * brought over from the system it replaces, or money taken outside the console. The executive
 * dashboard adds it to the business's revenue (live rows only, archived rows left out).
 *
 * Never declare a table whose payments are also written to the platform's payments table: that
 * money would be counted twice.
 */
export type RevenueSource = {
  /** One of the module's own tables, one row per payment. */
  table: TenantTable;
  /** The amount received, in cents. */
  amountCents: AnyPgColumn;
  /** What was refunded on that payment, in cents, when the table keeps it on the same row. It is counted on the payment's date. */
  refundedCents?: AnyPgColumn;
  /** When it was paid: a moment (timestamp with time zone), or a calendar day in Ithaca. */
  paid: { at: AnyPgColumn } | { day: AnyPgColumn };
  /** Which rows are money received (for example charges only, not $1 card checks). */
  where?: SQL;
  /** Where these numbers come from, shown beside the business on the executive dashboard. */
  note?: string;
};

/** One column shown in the Data browser and CSV export. */
export type ListColumn = {
  /** Property name on the row (camelCase). */
  key: string;
  label: string;
  format?: 'text' | 'money' | 'date' | 'datetime' | 'boolean';
};

/** A field a CSV column can be mapped to in the import tool. */
export type ImportField = { key: string; label: string; required: boolean };

/**
 * A table the platform should know about: it appears in the Data tab (browse, search, export,
 * archive, restore, purge), is covered by the tenant-isolation tests, and can be imported into.
 */
export type EntityDef<T extends TenantTable = TenantTable> = {
  /** Globally unique, "<owner>.<name>", e.g. "core.customer" or "<module>.order". */
  key: string;
  label: string;
  labelPlural: string;
  table: T;
  readPermission: string;
  writePermission: string;
  /** Short human name for one row, used in the activity log ("Archived customer 'Ana Lee'"). */
  titleOf: (row: Record<string, unknown>) => string;
  listColumns: ListColumn[];
  /** Property names searched by the Data tab's search box. */
  searchColumns: string[];
  /** Fields that are set when the record is created and can never be changed afterwards. */
  immutableFields?: string[];
  /**
   * Fields whose values never go into the activity log (it records "[hidden]" instead), for
   * details only some people may see, such as a card's billing address.
   */
  logHiddenFields?: string[];
  /**
   * The module shows these records on its own page (a path inside the staff app) instead of the
   * generic Data browser, which would list every field. The Data tab links there; the generic
   * browse, record and export pages answer "not found".
   */
  ownPage?: string;
  /**
   * The table is a legal or audit record that can only grow: rows are never changed, archived or
   * deleted (a database trigger enforces it). updateRecord, archiveRecord and restoreRecord refuse.
   * The value is the reason shown to anyone who tries.
   */
  appendOnly?: string;
  /**
   * Module rules about archiving ("delete"). Return a reason to refuse, or null to allow.
   * archiveRecord() calls it for EVERY archive — the Data tab, imports, the module's own
   * services — so a rule like "a signed estimate is never archived" cannot be bypassed.
   * Absent = always archivable.
   */
  archiveGuard?: (s: Scope, row: Record<string, unknown>) => Promise<string | null>;
  /** The same for restoring an archived row (a restore can break rules too). */
  restoreGuard?: (s: Scope, row: Record<string, unknown>) => Promise<string | null>;
  /**
   * Runs after this row is archived or restored, in the same transaction, for anything that
   * depends on it (for example re-pricing the invoice a line belongs to).
   */
  afterArchiveOrRestore?: (s: Scope, row: Record<string, unknown>) => Promise<void>;
  /**
   * Clean-up outside the database after a row is permanently deleted (for example removing
   * a stored file's bytes). Most entities do not need this.
   */
  afterPurge?: (row: Record<string, unknown>) => Promise<void>;
  /** Present = the import tool can create these from a CSV. */
  import?: {
    fields: ImportField[];
    /** Turns one mapped CSV row into values for createRecord. Throw ValidationError to reject. */
    toValues: (row: Record<string, string>) => Record<string, unknown>;
  };
};

export type NavItem = { label: string; path: string };

/** What a portal page receives. */
/** A CSV the staff app made (ModuleManifest.staffExports). */
export type StaffExport = { filename: string; csv: string; rows: number };

export type PortalPageProps = {
  ctx: BusinessContext;
  /** Values captured from ":name" parts of the route path. */
  params: Record<string, string>;
  searchParams: Record<string, string | undefined>;
  /** Prefix for links inside the portal, e.g. "/console/<business>/live/app". */
  basePath: string;
  /** On a customer link's page: the signed link token behind it (src/core/links). */
  linkToken?: string;
};

export type RouteDef = {
  /** Path inside the portal. "" is the portal home. ":id" captures a value. */
  path: string;
  title: string;
  /** The permission needed to open this page. */
  permission: string;
  /**
   * The page: a server-side function (usually async) that takes PortalPageProps and returns
   * what to show. The platform calls it directly, so it must not be a 'use client' component
   * and must not use React hooks. See "About route pages" in docs/MODULE_GUIDE.md.
   */
  component: (props: PortalPageProps) => ReactNode | Promise<ReactNode>;
};

export type PortalDef = { nav: NavItem[]; routes: RouteDef[] };

/** A key number on the business Overview tab. */
export type WidgetDef = {
  key: string;
  label: string;
  permission: string;
  /** Returns the value to display, already formatted, plus an optional hint line. */
  load: (s: Scope) => Promise<{ value: string; hint?: string }>;
};

export type HealthCheck = { name: string; ok: boolean; detail: string };

/** One input in the module's Settings form. */
export type SettingField = {
  key: string;
  label: string;
  type: 'number' | 'text' | 'boolean';
  help?: string;
};

/**
 * A kind of customer link (src/core/links): a signed, expiring link about one record that
 * someone without an account can open, e.g. "review and sign this estimate".
 */
export type LinkPurposeDef = {
  /** Must start with "<module key>.". */
  key: string;
  /**
   * Exactly what the link may do. Module permissions, plus at most the core permissions in
   * LINK_ALLOWED_CORE_PERMISSIONS (src/core/links/links.ts). Checked by validateRegistry().
   */
  permissions: string[];
  /**
   * Files the link may open, by name, at /l/<token>/file/<name> (e.g. the terms PDF shown
   * before signing). Returns null for a name it does not serve; runs with the link's context.
   */
  files?: (ctx: BusinessContext, name: string) => Promise<LinkFile | null>;
  /**
   * The short form of this link (src/core/links/short.ts): "/<kind>/<number>-<code>". `kind` is
   * one lowercase letter with its own page under src/app (e.g. "e" estimate, "i" invoice);
   * `number` gives the record's document number, run with the link's context (used when an old
   * long link is opened and redirected to its short link).
   */
  shortLink?: { kind: string; number: (ctx: BusinessContext, subjectId: string) => Promise<string | null> };
};

/** A file served to a customer link (inline, never cached). */
export type LinkFile = { filename: string; contentType: string; bytes: Uint8Array };

/**
 * A public intake: a way for a website the business owns to put ONE kind of record into the
 * business (a quote request becoming a lead). The visitor has no account and no link, so the
 * door is narrow: it holds exactly `permissions` (module permissions only, checked by
 * validateRegistry()) and `run` must check everything the website sent.
 */
export type PublicIntakeDef = {
  /** Must start with "<module key>.". */
  key: string;
  /** Exactly what the intake may do. Module permissions only, never a core one. */
  permissions: string[];
  /** Turns what the website sent into a record. Throws ValidationError for bad input. */
  run: (ctx: BusinessContext, body: unknown) => Promise<void>;
  /**
   * Set only for a provider's webhook (a card processor telling the business something), served
   * at /api/public/hooks/<business slug>/<key without "<module key>.">. `read` checks the raw
   * request itself, its signature above all, and returns the body to run with, or null to refuse
   * it. The environment is fixed here, never taken from the request. An intake without this is
   * never reachable at that address.
   */
  webhook?: { environment: Environment; read: (payload: string, headers: Headers) => unknown };
  /**
   * Set only for a form on the business's own website, served at
   * /api/public/forms/<business slug>/<key without "<module key>.">, from a browser on one of
   * `origins()`. `environment()` says where what it sends is saved; null means the form is switched
   * off and the address does not exist (404). Both are read from the server's settings at each
   * request, never from the request. Not with `webhook`.
   */
  form?: { environment: () => Environment | null; origins: () => string[] };
};

/**
 * The pages of an account portal, shown by src/app/resident. Loaded only when a page of it is
 * opened, so its pages cost the console nothing.
 */
export type AccountPortalApp = {
  title: string;
  /** Whose portal it is: the end of every browser tab title. */
  owner: string;
  description: string;
  /** Around every page behind sign-in. Sends people without a session to the sign-in page. */
  Shell: (props: { children: ReactNode }) => ReactNode | Promise<ReactNode>;
  SignIn: (props: { query: Record<string, string | undefined> }) => ReactNode | Promise<ReactNode>;
  /** A one-time link made by staff in test mode: signs in as a test customer, then redirects. */
  enter: (token: string) => Promise<never>;
  /** The page at this path (its parts, none for the home page), or null when there is none. */
  page: (path: string[], query: Record<string, string | undefined>) => { title: string; content: ReactNode } | null;
  /** A file of the signed-in person; checks the session and whose it is. */
  file: (kind: string, id: string) => Promise<Response>;
  /** A payment processor's webhook. Checks the signature itself. */
  processorNews: (payload: string, headers: Headers) => Promise<{ status: number; body: string }>;
};

/** A public website where customers order from the business (src/core/sites/shop-site.ts). */
export type ShopSiteApp = {
  /** Answers every path of the site, as parts. `origin` is the site's own address. */
  handle: (request: Request, path: string[], shop: { ctx: BusinessContext; origin: string }) => Promise<Response>;
};

/**
 * A business's public website with its customers' accounts (src/core/sites), served at its own
 * address. `handle` answers every request there; `path` is the address split at the slashes.
 */
export type CustomerSiteApp = { handle: (request: Request, path: string[]) => Promise<Response> };

export type ModuleManifest = {
  /** Must equal the slug of the business this module serves (the name used in its URLs). */
  key: string;
  name: string;
  version: string;
  status: 'scaffold' | 'in_development' | 'live';
  description: string;
  /** Shown on the "not built yet" page and in the module registry. */
  plannedScope: string[];

  permissions: PermissionDef[];
  entities: EntityDef[];
  portals: {
    staff: PortalDef;
    /** Absent = this module has no customer portal yet. */
    customer?: PortalDef;
    /** Absent = this module has no field (mobile crew) portal yet. */
    field?: PortalDef;
  };
  /**
   * The business's public website where customers order, at its own address (SHOP_SITES) and nowhere
   * else. Visitors get exactly `permissions`. Absent = no such site.
   */
  shopSite?: { permissions: string[]; load: () => Promise<ShopSiteApp> };
  /**
   * Work to run on a schedule (hosting's cron calls /api/cron/scheduled). Runs once per
   * business and per mode (live, test) as the system actor. `settingKey` names a boolean
   * module setting that must be on, so a business switches it on deliberately.
   */
  scheduledTasks?: { key: string; settingKey?: string; run: (s: Scope, now: Date) => Promise<string> }[];
  /**
   * What the card processor's webhook reports about this business's payments (a payment that
   * succeeded or failed, a refund, a dispute). Must be safe to run twice. Returns a short note.
   */
  paymentEvents?: (ctx: BusinessContext, event: ProviderEvent) => Promise<string>;
  /**
   * Files the staff app makes on request (for example a PDF opened from a preview before it is
   * sent), served at /console/<business>/<mode>/app-file/<name>. Runs with the signed-in staff
   * member's context: it checks its own permissions. Returns null for a name it does not serve.
   */
  staffFiles?: (ctx: BusinessContext, name: string) => Promise<LinkFile | null>;
  /**
   * CSV downloads of the staff app's lists, served at /console/<business>/<mode>/app-export/<list>
   * with the list page's own query (filters, search, date range). Runs with the signed-in staff
   * member's context: it checks its own permissions and logs the export. Returns null for a
   * list it does not export.
   */
  staffExports?: (ctx: BusinessContext, list: string, query: Record<string, string | undefined>) => Promise<StaffExport | null>;
  /** Customer links this module hands out. Served at /l/<token>/… from portals.customer. */
  linkPurposes?: LinkPurposeDef[];
  publicIntakes?: PublicIntakeDef[];
  /**
   * A portal for customers who sign in with an account this module keeps (src/core/accounts), e.g.
   * the residents' portal. `permissions` is what its service code may use, checked like a link
   * purpose's; the module narrows every query to the signed-in account.
   */
  accountPortal?: { permissions: string[]; load: () => Promise<AccountPortalApp> };
  /**
   * The business's own website, where customers sign up, order and pay (src/core/sites).
   * `permissions` is what its service code may use (module permissions, the core ones a customer link
   * may hold, and customers.write: people sign up there). Every query is narrowed to the customer.
   */
  customerSite?: { permissions: string[]; load: () => Promise<CustomerSiteApp> };
  widgets: WidgetDef[];
  /**
   * The console's search box (Ctrl/Cmd-K) on this business's pages: records matching what was
   * typed. The module checks what the person may read; at most a few hits per kind.
   */
  search?: (ctx: BusinessContext, query: string, basePath: string) => Promise<SearchHit[]>;
  /**
   * Replaces the Overview's "Upcoming confirmed appointments" (a count of appointments, one per
   * resource) with the module's own count of what is coming up, so the Overview never disagrees
   * with the module's dashboard. Only the label and the count change.
   */
  upcoming?: {
    label: string;
    permission: string;
    load: (s: Scope) => Promise<number>;
  };
  /** The module's main unit of work, counted on the executive dashboard (for example "Orders"). */
  workItem?: {
    label: string;
    /** Entity key whose rows are counted, by created date. */
    entityKey: string;
  };
  /** Money the module records in its own tables, added to its revenue on the executive dashboard. */
  revenue?: RevenueSource[];
  /**
   * The business's admins run it from inside the app (managers' feedback round 1, Nov 2026):
   * the console tab bar is gone for this business (for everyone, super admin included) and the
   * app's sections gain Data and Activity log; the app's Settings joins the module settings and
   * People and access. Business admins may change the module settings (not the portals).
   */
  adminInApp?: boolean;
  /** The areas of the app's Settings page (…/settings?area=<key>), for the combined Settings. */
  settingsAreas?: { key: string; label: string }[];
  /** Module configuration, edited in the console's Settings tab. */
  settings?: {
    schema: z.ZodType<Record<string, unknown>>;
    defaults: Record<string, unknown>;
    /** How each setting is shown in the Settings form. */
    fields: SettingField[];
  };
  featureFlags?: { key: string; description: string }[];
  /** Fills a business with fake data. Used for the sandbox and for local demo data. */
  seedDemoData?: (s: Scope) => Promise<void>;
  healthChecks?: (s: Scope) => Promise<HealthCheck[]>;
};

/** Helper so manifests get type-checked where they are written. */
export function defineModule(manifest: ModuleManifest): ModuleManifest {
  return manifest;
}

export type { ReactNode };

/** One search result: shown under its group, opens `href`. */
export type SearchHit = { group: string; label: string; detail?: string; href: string };
