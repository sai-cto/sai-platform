/** The words SAI Labs' tables and rules share. Labels and the rules about them are in rules.ts. */

export type ClientKind = 'business' | 'student_org' | 'startup' | 'nonprofit' | 'internal';
export type ClientStatus = 'prospect' | 'active' | 'paused' | 'former';
export type NoteKind = 'note' | 'call' | 'meeting' | 'email';

export type ServiceLine = 'website' | 'consulting' | 'software';
export type EngagementKind = 'build' | 'care_plan' | 'package' | 'hourly' | 'retainer' | 'license';
export type EngagementStatus = 'proposed' | 'active' | 'paused' | 'ended';
export type Interval = 'month' | 'year';

export type AssetKind = 'site' | 'domain' | 'dns' | 'email' | 'hosting' | 'repo' | 'app' | 'account';
export type AccountOwner = 'client' | 'sai';
export type HeldBy = 'sai' | 'client' | 'both';

export type MonitorKind = 'http' | 'tls' | 'dns' | 'email_auth' | 'domain_expiry';
export type MonitorState = 'unknown' | 'up' | 'warn' | 'down';
export type DnsType = 'A' | 'AAAA' | 'CNAME' | 'MX' | 'TXT' | 'NS';

/** What a monitor expects. Each kind reads only its own fields. */
export type MonitorConfig = {
  /** http: a path to open (default "/") and text the page must contain. */
  path?: string;
  contains?: string;
  /** dns: the record type and the values it must have (empty = it must merely exist). */
  recordType?: DnsType;
  values?: string[];
  /** email_auth: DKIM selectors that must be published ("google", "selector1"). */
  dkimSelectors?: string[];
};

/** One monitor's result in a sweep (for the board's response-time sparklines). */
export type SweepResult = { id: string; state: MonitorState; ms: number | null };

export type InvoiceStatus = 'draft' | 'sent' | 'paid' | 'void';
