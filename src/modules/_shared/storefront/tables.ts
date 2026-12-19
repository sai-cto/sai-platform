/** What visitors of a business's website write to it: one table per module, under its own name. */
import { index, text, timestamp } from 'drizzle-orm/pg-core';
import { tenantTable } from '@/core/db/tenant-table';

export type MessageKind = 'question' | 'subscriber';

/** `name` is plain text on purpose: every module's messages table then has one and the same type. */
export function websiteMessagesTable(name: string) {
  return tenantTable(
    name,
    {
      /** A question from the contact form, or somebody who asked for the emails. */
      kind: text('kind').$type<MessageKind>().notNull().default('question'),
      name: text('name'),
      email: text('email').notNull(),
      phone: text('phone'),
      body: text('body'),
      answeredAt: timestamp('answered_at', { withTimezone: true }),
      answeredBy: text('answered_by'),
    },
    (t) => [index(`${name}_open_idx`).on(t.businessId, t.environment, t.kind, t.answeredAt)],
  );
}

export type WebsiteMessagesTable = ReturnType<typeof websiteMessagesTable>;
export type WebsiteMessage = WebsiteMessagesTable['$inferSelect'];
