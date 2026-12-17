import { loadAccountPortal } from '@/core/accounts/account-portal';

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }): Promise<never> {
  const { token } = await params;
  return (await loadAccountPortal()).enter(token);
}
