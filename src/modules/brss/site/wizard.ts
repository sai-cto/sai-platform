/**
 * The numbered order forms (BRSS_WizardProcess): one step open at a time, finished ones folded with a
 * summary and a tick, and "Complete Order". What the customer has typed travels with the page as JSON
 * in a hidden field; the server checks all of it again at every step and once more before it saves
 * anything, so nothing in it has to be trusted.
 */
import type { Errors, Message } from './forms';
import { attrs, html, type Html } from './html';

export type Step<D> = {
  key: string;
  name: string;
  /** Shown as "(Optional)"; the order can be completed without it. */
  optional?: boolean;
  /** Needed to place the order, though the customer may leave it for last. Optional steps are not. */
  summary: (draft: D) => Html | null;
  body: (draft: D, errors: Errors) => Html;
  /** Field errors (by field name) and messages for the top of the form. */
  check: (draft: D) => { errors?: Errors; messages?: string[] };
};

export type WizardState = { active: string; done: string[] };

export function parseDraft<D extends object>(text: string | null, empty: D): { draft: D; state: Partial<WizardState> } {
  let given: Record<string, unknown> = {};
  try {
    const value: unknown = JSON.parse((text ?? '').slice(0, 30_000) || '{}');
    if (value && typeof value === 'object' && !Array.isArray(value)) given = value as Record<string, unknown>;
  } catch {
    given = {};
  }
  const state = (given.wizard ?? {}) as Partial<WizardState>;
  return {
    draft: sameShape(empty, given) as D,
    state: { active: typeof state.active === 'string' ? state.active : undefined, done: Array.isArray(state.done) ? state.done.filter((k): k is string => typeof k === 'string') : undefined },
  };
}

/** The same fields as `empty`, with the given values where they are of the same kind. */
function sameShape(empty: unknown, given: unknown): unknown {
  if (typeof empty === 'string') return typeof given === 'string' ? given.slice(0, 2000) : empty;
  if (typeof empty === 'boolean') return typeof given === 'boolean' ? given : empty;
  if (empty && typeof empty === 'object') {
    const from = given && typeof given === 'object' ? (given as Record<string, unknown>) : {};
    // An empty object in the shape holds any text by any name (quantities by product).
    if (Object.keys(empty).length === 0) return Object.fromEntries(Object.entries(from).filter((e): e is [string, string] => typeof e[1] === 'string').slice(0, 100).map(([k, v]) => [k, v.slice(0, 20)]));
    return Object.fromEntries(Object.entries(empty).map(([key, value]) => [key, sameShape(value, from[key])]));
  }
  return empty;
}

/** Puts one group of posted fields ("pick.room" …) over what the draft holds. Unticked boxes are not posted. */
export function mergeGroup<G extends object>(current: G, form: FormData, group: string, checkboxes: (keyof G & string)[] = []): G {
  const entries = Object.entries(current).map(([key, value]) => {
    if (checkboxes.includes(key as keyof G & string)) return [key, form.get(`${group}.${key}`) === '1'];
    const posted = form.get(`${group}.${key}`);
    return [key, typeof posted === 'string' ? posted.trim().slice(0, 2000) : value];
  });
  return Object.fromEntries(entries) as G;
}

const CHECK = html`<span class="c fa fa-check-circle"></span>`;

export function renderSteps<D>(steps: Step<D>[], state: WizardState, draft: D, errors: Errors, button: string): Html {
  return html`${steps.map((step, i) => {
    const title = `${step.name}${step.optional ? ' (Optional)' : ''}`;
    if (step.key === state.active)
      return html`<div class="order-section expanded clearfix">
<div class="order-section-title"><span class="n">${i + 1}.</span> ${title}</div>
<div class="order-section-body">${step.body(draft, errors)}
<br /><br />${i < steps.length - 1 ? html`<a href="#" class="btn" data-action="next">Save and go to Next step</a>` : html`<a href="#" class="btn" data-action="complete">${button}</a>`}
</div>
</div>`;
    const done = state.done.includes(step.key);
    return html`<a href="#" class="order-section collapsed" data-action="goto" data-arg="${step.key}"><span class="order-section-title"><span class="n">${i + 1}.</span>${done ? CHECK : null} ${title}</span>${done ? html`<span class="order-section-body">${step.summary(draft)}</span>` : null}</a>`;
  })}`;
}

export type Moved = { state: WizardState; errors: Errors; messages: Message[] };

const asMessages = (texts: string[] | undefined): Message[] => (texts ?? []).map((text) => ({ severity: 'error', text }));
const isFine = (result: { errors?: Errors; messages?: string[] }) => Object.keys(result.errors ?? {}).length === 0 && (result.messages ?? []).length === 0;

/** "Save and go to Next step", or a click on another step. */
export function moveTo<D>(steps: Step<D>[], state: WizardState, draft: D, target: string | null): Moved {
  const at = steps.findIndex((step) => step.key === state.active);
  const to = target === null ? at + 1 : steps.findIndex((step) => step.key === target);
  if (to < 0 || to >= steps.length) return { state, errors: {}, messages: [] };
  const result = steps[at].check(draft);
  const fine = isFine(result);
  // Going back never asks for this step to be finished first.
  if (!fine && to > at) return { state, errors: result.errors ?? {}, messages: asMessages(result.messages) };
  const without = state.done.filter((key) => key !== state.active && key !== steps[to].key);
  return { state: { active: steps[to].key, done: fine ? [...without, state.active] : without }, errors: {}, messages: [] };
}

/** "Complete Order": the open step and every step that is needed must be right. */
export function readyToPlace<D>(steps: Step<D>[], state: WizardState, draft: D): Moved & { ready: boolean } {
  const active = steps.find((step) => step.key === state.active)!;
  const result = active.check(draft);
  if (!isFine(result)) return { ready: false, state, errors: result.errors ?? {}, messages: asMessages(result.messages) };
  // Every other step is checked again here, whatever the page says is done.
  const missing = steps.filter((step) => step.key !== active.key && (!isFine(step.check(draft)) || (!step.optional && !state.done.includes(step.key))));
  const done = [...new Set([...state.done.filter((key) => !missing.some((step) => step.key === key)), active.key])];
  if (missing.length > 0) return { ready: false, state: { ...state, done }, errors: {}, messages: asMessages([`Please complete the following steps: ${missing.map((step) => step.name).join(', ')}.`]) };
  return { ready: true, state: { ...state, done }, errors: {}, messages: [] };
}

export function draftField(draft: object, state: WizardState, key: string): Html {
  return html`<input${attrs({ type: 'hidden', name: 'draft', value: JSON.stringify({ ...draft, wizard: state }) })} /><input${attrs({ type: 'hidden', name: 'key', value: key })} />`;
}
