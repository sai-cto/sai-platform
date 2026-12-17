/** PRODUCTION: the yearbook's sections and pages, as a list by section or a board by status. */
import Link from 'next/link';
import type { PortalPageProps } from '@/core/modules/contract';
import { withScope } from '@/core/db/scope';
import { can } from '@/core/rbac/permissions';
import { ActionForm } from '@/ui/action-form';
import { buttonClass } from '@/ui/button';
import { cn } from '@/ui/cn';
import { ConfirmButton } from '@/ui/confirm-button';
import { Card, EmptyState, Field, PageHeader, Table, Td, Th, inputClass } from '@/ui/layout';
import { RowLink } from '@/ui/row-link';
import { addPagesAction, addSectionAction, advancePageAction, removePageAction, removeSectionAction, starterSectionsAction, updatePageAction, updateSectionAction } from '../actions';
import { P } from '../permissions';
import { PAGE_STEPS } from '../rules';
import { teamNames, todayFor } from '../services/common';
import { STARTER_SECTIONS, getPage, listPages, listSections, type PageRow, type PageWithSection, type SectionRow } from '../services/production';
import { DialogButton } from './dialog-button';
import { AssigneeField, BackLink, Chips, Due, NextButton, Notes, PageBadge, PageLink, SeenAt, Select, StepTrack, formatDay, hrefWith } from './parts';

type Bind = readonly [slug: string, mode: string];
const nextLabel = (p: PageRow) => PAGE_STEPS.find((s) => s.key === p.status)?.next ?? null;

/** What a page is still short of, in a few words. */
export function needsText(p: Pick<PageRow, 'photosNeeded' | 'photosReceived' | 'contentNeeded'>): string | null {
  const photos = p.photosNeeded - p.photosReceived;
  return [photos > 0 ? `${photos} photo${photos === 1 ? '' : 's'}` : null, p.contentNeeded].filter(Boolean).join(' · ') || null;
}

function SectionFields({ id, section, team }: { id: string; section?: SectionRow; team: string[] }) {
  return (
    <>
      <Field label="Section name" htmlFor={`${id}-name`}><input id={`${id}-name`} name="name" required maxLength={100} defaultValue={section?.name ?? ''} placeholder="e.g. Athletics" className={inputClass} /></Field>
      <AssigneeField id={`${id}-editor`} name="editor" label="Section editor" team={team} current={section?.editor ?? null} />
      <Field label="Whole section due" htmlFor={`${id}-due`}><input id={`${id}-due`} type="date" name="dueOn" defaultValue={section?.dueOn ?? ''} className={inputClass} /></Field>
    </>
  );
}

function SectionCard({ section, pages, team, bind, canWrite, today, here }: { section: SectionRow; pages: PageRow[]; team: string[]; bind: Bind; canWrite: boolean; today: string; here: string }) {
  const done = pages.filter((p) => p.status === 'done').length;
  const facts = [pages.length ? `${done} of ${pages.length} pages done` : 'No pages yet', section.editor ? `Editor: ${section.editor}` : null, section.dueOn ? `Due ${formatDay(section.dueOn)}` : null];
  return (
    <Card
      flush title={section.name} description={facts.filter(Boolean).join(' · ')} tone={pages.length > 0 && done === pages.length ? 'emerald' : 'sky'}
      actions={canWrite ? (
        <div className="flex flex-wrap gap-2">
          <DialogButton label="Add pages" title={`Add pages to ${section.name}`} variant="primary" testId={`add-pages-${section.position}`}>
            <ActionForm action={addPagesAction.bind(null, ...bind, section.id)} submitLabel="Add pages">
              <Field label="Pages, one per line" htmlFor={`pages-${section.id}`} help="Start a line with its page number if you know it: “12 Move-in day”.">
                <textarea id={`pages-${section.id}`} name="pages" rows={6} required className={cn(inputClass, 'h-auto py-2 sm:h-auto')} placeholder={'12 Move-in day\n13 First snow'} />
              </Field>
            </ActionForm>
          </DialogButton>
          <DialogButton label="Edit" title={`Edit ${section.name}`} testId={`edit-section-${section.position}`}>
            <ActionForm action={updateSectionAction.bind(null, ...bind, section.id)} submitLabel="Save" resetOnSuccess={false}><SectionFields id={`sec-${section.id}`} section={section} team={team} /></ActionForm>
            {pages.length === 0 ? (
              <div className="mt-4 border-t border-zinc-100 pt-3">
                <ConfirmButton action={removeSectionAction.bind(null, ...bind, section.id)} variant="danger" confirmTitle={`Remove ${section.name}?`} confirmBody="It has no pages. A manager can bring it back from the Data tab." confirmLabel="Remove">Remove section</ConfirmButton>
              </div>
            ) : null}
          </DialogButton>
        </div>
      ) : null}
    >
      {pages.length ? (
        <Table>
          <thead><tr><Th className="min-w-36 sm:w-[26%]">Page</Th><Th className="sm:w-[15%]">Status</Th><Th className="sm:w-[15%]">Assigned to</Th><Th className="min-w-32 sm:w-[18%]">Still needs</Th><Th className="sm:w-[12%]">Due</Th><Th>Next step</Th></tr></thead>
          <tbody>
            {pages.map((p) => (
              <RowLink key={p.id} href={`${here}/pages/${p.id}`} testId="page-row">
                <Td><PageLink href={`${here}/pages/${p.id}`}>{p.title}</PageLink>{p.pageNumber ? <span className="block text-xs text-zinc-600">p. {p.pageNumber}</span> : null}</Td>
                <Td><PageBadge status={p.status} /></Td>
                <Td>{p.assignee ?? <span className="text-zinc-600">Nobody yet</span>}</Td>
                <Td><span className="line-clamp-2 max-w-56">{needsText(p) ?? '—'}</span></Td>
                <Td><Due day={p.dueOn} today={today} done={p.status === 'done'} /></Td>
                <Td>{canWrite ? <NextButton primary={false} action={advancePageAction.bind(null, ...bind, p.id, p.status)} label={nextLabel(p)} /> : null}</Td>
              </RowLink>
            ))}
          </tbody>
        </Table>
      ) : <p className="p-4 text-sm text-zinc-600">Add this section’s pages to give them out.</p>}
    </Card>
  );
}

function Board({ pages, bind, canWrite, today, here }: { pages: PageWithSection[]; bind: Bind; canWrite: boolean; today: string; here: string }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" data-testid="production-board">
      {PAGE_STEPS.map((step) => {
        const column = pages.filter((p) => p.page.status === step.key);
        return (
          <section key={step.key} aria-label={step.label} className="min-w-0 rounded-lg border border-zinc-200 bg-zinc-50 p-2">
            <h2 className="mb-2 flex items-center justify-between px-1 text-sm font-semibold text-zinc-900">{step.label}<span className="text-xs text-zinc-600 tabular-nums">{column.length}</span></h2>
            <ul className="space-y-2">
              {column.map(({ page: p, section }) => (
                <li key={p.id} className="rounded-md border border-zinc-200 bg-white p-2.5 text-sm">
                  <PageLink href={`${here}/pages/${p.id}`}>{p.title}</PageLink>
                  <p className="text-xs text-zinc-600">{section}{p.pageNumber ? ` · p. ${p.pageNumber}` : ''} · {p.assignee ?? 'nobody yet'}</p>
                  {needsText(p) ? <p className="mt-1 text-xs text-amber-800">Needs {needsText(p)}</p> : null}
                  {p.dueOn && p.status !== 'done' ? <p className="mt-1 text-xs"><Due day={p.dueOn} today={today} /></p> : null}
                  {canWrite && nextLabel(p) ? <div className="mt-2"><NextButton primary={false} action={advancePageAction.bind(null, ...bind, p.id, p.status)} label={nextLabel(p)} /></div> : null}
                </li>
              ))}
              {column.length ? null : <li className="px-1 py-2 text-xs text-zinc-600">No pages</li>}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export async function ProductionPage({ ctx, basePath, searchParams }: PortalPageProps) {
  const here = `${basePath}/production`;
  const { who } = searchParams;
  const view = searchParams.view === 'board' ? 'board' : 'list';
  const [{ sections, pages }, team] = await Promise.all([withScope(ctx, P.productionRead, async (s) => ({ sections: await listSections(s), pages: await listPages(s, { who }) })), teamNames(ctx)]);
  const canWrite = can(ctx, P.productionWrite);
  const bind: Bind = [ctx.business.slug, ctx.environment];
  const today = todayFor(ctx);
  const done = pages.filter((p) => p.page.status === 'done').length;
  const shown = who ? sections.filter((sec) => pages.some((p) => p.page.sectionId === sec.id)) : sections;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Production"
        description={pages.length ? `${done} of ${pages.length} pages done. Open a page to say who has it and what it needs.` : 'The yearbook’s sections and pages: who has each one, what it needs and when it is due.'}
        actions={canWrite ? (
          <DialogButton label="Add section" title="Add a section" variant="primary" testId="add-section">
            <ActionForm action={addSectionAction.bind(null, ...bind)} submitLabel="Add section"><SectionFields id="new-section" team={team} /></ActionForm>
          </DialogButton>
        ) : null}
      />
      {sections.length === 0 ? (
        <Card>
          <EmptyState title="The book has no sections yet" action={canWrite ? <ConfirmButton action={starterSectionsAction.bind(null, ...bind)} variant="primary" size="md">Start with the usual sections</ConfirmButton> : null}>
            Start with {STARTER_SECTIONS.join(', ')}, then rename, add or remove any. Or press Add section.
          </EmptyState>
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <Chips label="View" current={view} items={[{ key: 'list', label: 'By section', href: hrefWith(here, { who }, {}) }, { key: 'board', label: 'By status', href: hrefWith(here, { who }, { view: 'board' }) }]} />
            <form action={here} className="flex items-end gap-2">
              {view === 'board' ? <input type="hidden" name="view" value="board" /> : null}
              <Field label="Assigned to" htmlFor="prod-who">
                <Select id="prod-who" name="who" defaultValue={who ?? ''}><option value="">Anyone</option><option value="nobody">Nobody yet</option>{team.map((n) => <option key={n} value={n}>{n}</option>)}</Select>
              </Field>
              <button className={buttonClass({ variant: 'secondary' })}>Show</button>
            </form>
          </div>
          {view === 'board' ? <Board pages={pages} bind={bind} canWrite={canWrite} today={today} here={here} /> : (
            <div className="space-y-4">
              {shown.map((sec) => <SectionCard key={sec.id} section={sec} pages={pages.filter((p) => p.page.sectionId === sec.id).map((p) => p.page)} team={team} bind={bind} canWrite={canWrite} today={today} here={here} />)}
              {shown.length ? null : <Card><EmptyState title="No pages for this person" action={<Link href={here} className={buttonClass()}>Show everyone</Link>} /></Card>}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export async function PagePage({ ctx, basePath, params }: PortalPageProps) {
  const here = `${basePath}/production`;
  const [{ page: p, sections, notes }, team] = await Promise.all([withScope(ctx, P.productionRead, (s) => getPage(s, params.id)), teamNames(ctx)]);
  const canWrite = can(ctx, P.productionWrite);
  const bind: Bind = [ctx.business.slug, ctx.environment];
  const section = sections.find((s) => s.id === p.sectionId);
  return (
    <div className="space-y-4">
      <BackLink href={here}>All pages</BackLink>
      <PageHeader title={p.title} description={[section?.name, p.pageNumber ? `page ${p.pageNumber}` : null, p.dueOn ? `due ${formatDay(p.dueOn)}` : null].filter(Boolean).join(' · ')} />
      <Card title="Where it stands" tone="emerald">
        <div className="space-y-4">
          <StepTrack steps={PAGE_STEPS} current={p.status} />
          {needsText(p) ? <p className="text-sm text-amber-900">Still needs: {needsText(p)}</p> : null}
          {canWrite && nextLabel(p) ? <div className="flex items-center gap-2"><span className="text-sm text-zinc-700">Next:</span><NextButton size="md" action={advancePageAction.bind(null, ...bind, p.id, p.status)} label={nextLabel(p)} /></div> : null}
        </div>
      </Card>
      {canWrite ? (
        <Card title="Details" tone="sky">
          <ActionForm action={updatePageAction.bind(null, ...bind, p.id)} submitLabel="Save" resetOnSuccess={false} className="grid grid-cols-1 gap-3 space-y-0 sm:grid-cols-2 lg:grid-cols-4 [&>div:last-child]:col-span-full">
            <SeenAt row={p} />
            <Field label="Title" htmlFor="pg-title" className="sm:col-span-2"><input id="pg-title" name="title" required maxLength={200} defaultValue={p.title} className={inputClass} /></Field>
            <Field label="Section" htmlFor="pg-section"><Select key={p.sectionId} id="pg-section" name="sectionId" defaultValue={p.sectionId}>{sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
            <Field label="Page number" htmlFor="pg-number"><input id="pg-number" name="pageNumber" maxLength={20} defaultValue={p.pageNumber ?? ''} className={inputClass} /></Field>
            <Field label="Status" htmlFor="pg-status"><Select key={p.status} id="pg-status" name="status" defaultValue={p.status}>{PAGE_STEPS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</Select></Field>
            <AssigneeField id="pg-assignee" team={team} current={p.assignee} />
            <Field label="Due" htmlFor="pg-due"><input id="pg-due" type="date" name="dueOn" defaultValue={p.dueOn ?? ''} className={inputClass} /></Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Photos needed" htmlFor="pg-need"><input id="pg-need" name="photosNeeded" type="number" min={0} max={999} defaultValue={p.photosNeeded} className={inputClass} /></Field>
              <Field label="Photos in" htmlFor="pg-have"><input id="pg-have" name="photosReceived" type="number" min={0} max={999} defaultValue={p.photosReceived} className={inputClass} /></Field>
            </div>
            <Field label="What else is missing" htmlFor="pg-content" className="sm:col-span-2 lg:col-span-4"><textarea id="pg-content" name="contentNeeded" rows={2} maxLength={2000} defaultValue={p.contentNeeded ?? ''} placeholder="e.g. Captions, a quote from the coach" className={cn(inputClass, 'h-auto py-2 sm:h-auto')} /></Field>
          </ActionForm>
          <div className="mt-4 border-t border-zinc-100 pt-3">
            <ConfirmButton action={removePageAction.bind(null, ...bind, p.id)} variant="danger" confirmTitle="Remove this page?" confirmBody="It leaves the book’s plan. A manager can bring it back from the Data tab." confirmLabel="Remove page">Remove page</ConfirmButton>
          </div>
        </Card>
      ) : null}
      <Notes ctx={ctx} subject={{ pageId: p.id }} notes={notes} />
    </div>
  );
}
