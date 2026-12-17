import { loadAccountPortal } from '@/core/accounts/account-portal';

export async function GET(_request: Request, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind, id } = await params;
  return (await loadAccountPortal()).file(kind, id);
}
