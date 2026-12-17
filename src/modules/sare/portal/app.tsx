/** The resident portal as the app sees it (ModuleManifest.accountPortal): its pages, files and processor news. */
import type { ReactNode } from 'react';
import type { AccountPortalApp } from '@/core/modules/contract';
import { enterPortal } from './enter';
import { portalFile } from './file-route';
import { DocumentsPage } from './pages/documents';
import { HomePage } from './pages/home';
import { MaintenancePage, NewRequestPage, RequestPage } from './pages/maintenance';
import { ConversationPage, MessagesPage, NewMessagePage, NewsItemPage, NewsPage } from './pages/messages';
import { NoticesPage } from './pages/notices';
import { AddMethodPage, AutopayPage, MethodAddedPage, MethodsPage, PaymentPage, PayPage } from './pages/paying';
import { PaymentsPage } from './pages/payments';
import { ProfilePage } from './pages/profile';
import { SignInPage } from './pages/sign-in';
import { PortalShell } from './ui/shell';
import { handleStripeWebhook } from './webhook';

type Query = Record<string, string | undefined>;
type Route = { path: string; title: string; show: (query: Query, id: string) => ReactNode };

/** The first that fits wins, so fixed addresses come before ":id". */
const ROUTES: Route[] = [
  { path: '', title: 'Home', show: () => <HomePage /> },
  { path: 'payments', title: 'Payments', show: (q) => <PaymentsPage leaseId={q.lease} all={q.show === 'all'} /> },
  { path: 'payments/pay', title: 'Make a payment', show: (q) => <PayPage leaseId={q.lease} /> },
  { path: 'payments/autopay', title: 'Autopay', show: (q) => <AutopayPage leaseId={q.lease} /> },
  { path: 'payments/methods', title: 'Bank accounts and cards', show: (q) => <MethodsPage added={q.added} /> },
  { path: 'payments/methods/new', title: 'Add an account', show: (q) => <AddMethodPage next={q.next} /> },
  { path: 'payments/methods/added', title: 'Adding your account', show: (q) => <MethodAddedPage setup={q.session_id} /> },
  { path: 'payments/:id', title: 'Payment', show: (_, id) => <PaymentPage id={id} /> },
  { path: 'maintenance', title: 'Maintenance', show: () => <MaintenancePage /> },
  { path: 'maintenance/new', title: 'Request a repair', show: () => <NewRequestPage /> },
  { path: 'maintenance/:id', title: 'Repair request', show: (q, id) => <RequestPage id={id} sent={q.sent === '1'} /> },
  { path: 'documents', title: 'Lease and documents', show: () => <DocumentsPage /> },
  { path: 'messages', title: 'Messages', show: () => <MessagesPage /> },
  { path: 'messages/new', title: 'Message the office', show: () => <NewMessagePage /> },
  { path: 'messages/news', title: 'Building news', show: () => <NewsPage /> },
  { path: 'messages/news/:id', title: 'Building news', show: (_, id) => <NewsItemPage id={id} /> },
  { path: 'messages/:id', title: 'Conversation', show: (_, id) => <ConversationPage id={id} /> },
  { path: 'notices', title: 'Notifications', show: () => <NoticesPage /> },
  { path: 'profile', title: 'Profile', show: () => <ProfilePage /> },
];

function fits(route: string, path: string[]): boolean {
  const parts = route ? route.split('/') : [];
  return parts.length === path.length && parts.every((part, i) => part === ':id' || part === path[i]);
}

export const residentPortal: AccountPortalApp = {
  title: 'Resident portal',
  owner: 'Student Agencies Real Estate',
  description: 'Pay rent, ask for repairs and see your lease at The Student Agencies Building.',
  Shell: PortalShell,
  SignIn: SignInPage,
  enter: enterPortal,
  page(path, query) {
    const route = ROUTES.find((r) => fits(r.path, path));
    return route ? { title: route.title, content: route.show(query, path.at(-1) ?? '') } : null;
  },
  file: portalFile,
  processorNews: (payload, headers) => handleStripeWebhook(payload, headers.get('stripe-signature')),
};
