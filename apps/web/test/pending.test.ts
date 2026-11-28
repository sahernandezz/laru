/** A click that asks the service marks its button until the service answers, and a second click on it goes nowhere. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pendingOn, type PendingDocument, type PendingElement } from '../src/lib/pending.ts';

class El implements PendingElement {
  attrs = new Map<string, string>();
  readonly acts: boolean;
  readonly parent: El | null;
  constructor(acts = true, parent: El | null = null) { this.acts = acts; this.parent = parent; }
  closest(): PendingElement | null { return this.acts ? this : (this.parent?.closest() ?? null); }
  hasAttribute(n: string) { return this.attrs.has(n); }
  setAttribute(n: string, v: string) { this.attrs.set(n, v); }
  removeAttribute(n: string) { this.attrs.delete(n); }
}

function page() {
  const root = new El(false);
  let listener: Parameters<PendingDocument['addEventListener']>[1] = () => undefined;
  const later: Array<() => void> = [];
  const doc: PendingDocument = { documentElement: root, addEventListener: (_t, l) => { listener = l; } };
  const track = pendingOn(doc, (f) => later.push(f));
  /** what reaches the button's own handler: false when the click was stopped */
  const click = (target: unknown, handler: () => void = () => undefined) => {
    let stopped = false;
    listener({ target, preventDefault: () => undefined, stopImmediatePropagation: () => { stopped = true; } });
    if (!stopped) handler();
    return !stopped;
  };
  const nextTask = () => later.splice(0).forEach((f) => f());
  return { root, track, click, nextTask };
}

const deferred = () => { let resolve!: () => void, reject!: (e: Error) => void; const p = new Promise<void>((a, b) => { resolve = a; reject = b; }); return { p, resolve, reject }; };
const settled = () => new Promise((r) => setTimeout(r, 0));

test('the button a request came from is marked until it answers, and takes no second click meanwhile', async () => {
  const { root, track, click, nextTask } = page();
  const button = new El(), icon = new El(false, button);
  const req = deferred();
  assert.ok(click(icon, () => void track(req.p)), 'the first click reaches its handler');
  nextTask();
  assert.ok(button.hasAttribute('data-pending') && button.attrs.get('aria-busy') === 'true');
  assert.ok(root.hasAttribute('data-pending'), 'the page shows it too, should the button go');
  let again = 0;
  assert.equal(click(button, () => again++), false, 'a second click is stopped before its handler');
  assert.equal(again, 0);
  req.resolve();
  await settled();
  assert.ok(!button.hasAttribute('data-pending') && !button.hasAttribute('aria-busy') && !root.hasAttribute('data-pending'));
  assert.ok(click(button, () => again++), 'answered, it takes clicks again');
  assert.equal(again, 1);
});

test('a click that starts two requests waits for both; a failed one ends the wait as well', async () => {
  const { track, click, nextTask } = page();
  const button = new El(), a = deferred(), b = deferred();
  click(button, () => { void track(a.p); void track(b.p).catch(() => undefined); });
  nextTask();
  b.reject(new Error('409'));
  await settled();
  assert.ok(button.hasAttribute('data-pending'), 'one still on its way');
  a.resolve();
  await settled();
  assert.ok(!button.hasAttribute('data-pending'));
});

test('a request after the click (a poll, a screen loading) is no button\'s; a button that says it is busy keeps saying so', async () => {
  const { root, track, click, nextTask } = page();
  const button = new El();
  click(button);
  nextTask();
  const poll = deferred();
  void track(poll.p);
  assert.ok(!button.hasAttribute('data-pending') && !root.hasAttribute('data-pending'));
  // ActionButton sets aria-busy itself: the mark leaves it as it found it
  const own = new El(), req = deferred();
  own.setAttribute('aria-busy', 'true');
  click(own, () => void track(req.p));
  req.resolve();
  await settled();
  assert.ok(!own.hasAttribute('data-pending') && own.attrs.get('aria-busy') === 'true');
  // a click on what is not an action (a row, the page) marks nothing
  const row = new El(false);
  click(row, () => void track(deferred().p));
  assert.ok(!root.hasAttribute('data-pending'));
});
