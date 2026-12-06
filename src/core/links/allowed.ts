/**
 * Core permissions a customer link purpose may hold (checked by validateRegistry()).
 * Nothing about people, settings, the Data tab, test mode or deletion, ever.
 * Kept in its own file so the registry can import it without loading the link code.
 */
export const LINK_ALLOWED_CORE_PERMISSIONS = [
  'customers.read',
  'payments.read',
  'payments.write',
  'notifications.write',
  'files.read',
  'files.write',
  'scheduling.read',
] as const;

/**
 * Letters a short customer link may start with ("/e/1042-…"). Each has its own page under
 * src/app/<letter>; a module's link purpose picks one (LinkPurposeDef.shortLink).
 */
export const SHORT_LINK_KINDS = ['e', 'i'] as const;
