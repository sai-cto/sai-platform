import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { MessagesView } from '../../_shared/kit/messages-page';
import { listMessages, messageFilter } from '../../_shared/storefront/messages';
import { answerMessageAction } from '../actions';
import { brmMessages } from '../schema';

export async function MessagesPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const filter = messageFilter(searchParams.show);
  const rows = await withScope(ctx, 'customers.read', (s) => listMessages(s, brmMessages, filter));
  return <MessagesView basePath={basePath} filter={filter} rows={rows} canWrite={can(ctx, 'customers.write')} answer={(id) => answerMessageAction.bind(null, ctx.business.slug, ctx.environment, id)} />;
}
