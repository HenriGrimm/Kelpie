/**
 * Confirm card renderer. Approve is a click or the approve hotkey (main
 * registers it only while this card is up). Plain Return is never bound: this
 * panel never takes keyboard focus, so Return keeps going to the user's app.
 * Notable risk shows a countdown ring; core proceeds when it runs out and
 * closes the card with reason 'countdown'.
 */

import './confirm.css';

import type { ConfirmRequest } from '@kelpie/protocol';

import type { HudHotkeys } from '../../shared/ipc.ts';
import { $, h, kelpie, prefersReducedMotion } from '../shared/bridge.ts';

const card = $('#card');
const chip = $('#chip');
const appEl = $('#app');
const title = $('#title');
const facts = $('#facts');
const request = $('#request');
const note = $('#note');
const cancel = $('#cancel') as HTMLButtonElement;
const approve = $('#approve') as HTMLButtonElement;
const countText = $('#countText');
const prog = $('#prog');
const voice = $('#voice');
const stamp = $('#stamp');

let current: ConfirmRequest | null = null;
let timer = 0;

const SHIELD = '<svg viewBox="0 0 16 16"><path d="M8 1.8 L13.2 3.8 V7.6 C13.2 10.8 11 13.2 8 14.3 C5 13.2 2.8 10.8 2.8 7.6 V3.8 Z"/><path d="M8 5.2 V8.6"/><circle cx="8" cy="10.9" r="0.4" fill="currentColor"/></svg>';
const DOT = '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.6"/><path d="M8 5 V8.4 L10.2 9.8"/></svg>';

function cap(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function show(c: ConfirmRequest, hk: HudHotkeys): void {
  current = c;
  window.clearInterval(timer);
  stamp.className = 'stamp';
  stamp.textContent = '';
  const severe = c.risk === 'irreversible' || c.risk === 'floor';
  card.className = `card ${c.risk}`;
  card.style.animation = 'none';
  void card.offsetWidth;
  card.style.animation = '';

  chip.innerHTML = severe ? SHIELD : DOT;
  chip.append(severe ? 'Can’t be undone' : 'Worth a look');
  appEl.textContent = c.app?.name ? `in ${c.app.name}` : '';
  title.textContent = c.title;
  facts.replaceChildren(...c.facts.flatMap((f) => [h('dt', null, f.label), h('dd', null, f.value)]));
  request.textContent = `“${c.request}”`;
  note.textContent = severe ? 'Kelpie won’t do this without your explicit OK.' : '';

  const verb = cap(c.verb || 'Approve');
  approve.className = `btn ${severe ? 'danger' : 'primary'}`;
  approve.replaceChildren(severe ? verb : `${verb} now`, h('kbd', { 'aria-label': hk.approve }, hk.approve));
  approve.setAttribute('aria-label', `${verb}. Shortcut ${hk.approve}`);
  cancel.replaceChildren('Cancel', h('kbd', { 'aria-label': hk.stop }, hk.stop));
  cancel.setAttribute('aria-label', `Cancel. Shortcut ${hk.stop}`);
  voice.textContent = c.verb ? (hk.wake ? `or just say “${c.verb} it”` : `or press ${hk.ptt} and say “${c.verb} it”`) : '';

  if (!severe && c.countdownSec && c.countdownSec > 0) startCountdown(c.countdownSec);
  else card.classList.remove('counting');
  approve.disabled = false;
  cancel.disabled = false;
  measure();
}

function startCountdown(total: number): void {
  card.classList.add('counting');
  const started = Date.now();
  const len = 59.7;
  const reduced = prefersReducedMotion();
  const tick = () => {
    const left = Math.max(0, total * 1000 - (Date.now() - started));
    const secs = Math.ceil(left / 1000);
    countText.textContent = left > 0 ? `Going ahead in ${secs}s` : 'Going ahead…';
    prog.style.strokeDashoffset = String(len * (1 - left / (total * 1000)));
    if (left <= 0) window.clearInterval(timer);
  };
  tick();
  timer = window.setInterval(tick, reduced ? 1000 : 50);
}

function closed(confirmId: string, approved: boolean, reason: string): void {
  if (!current || current.confirmId !== confirmId) return;
  window.clearInterval(timer);
  approve.disabled = true;
  cancel.disabled = true;
  stamp.className = `stamp on ${approved ? 'ok' : 'no'}`;
  stamp.textContent = approved ? (reason === 'countdown' ? 'Going ahead' : 'Approved') : reason === 'stopped' ? 'Stopped' : 'Cancelled';
  current = null;
}

approve.addEventListener('click', () => {
  if (current) kelpie.send({ type: 'confirm.reply', confirmId: current.confirmId, approve: true });
});
cancel.addEventListener('click', () => {
  if (current) kelpie.send({ type: 'confirm.reply', confirmId: current.confirmId, approve: false });
});

function measure(): void {
  requestAnimationFrame(() => kelpie.send({ type: 'confirm.resize', height: Math.ceil(card.getBoundingClientRect().height) }));
}
new ResizeObserver(() => measure()).observe(card);

kelpie.on((push) => {
  if (push.kind === 'confirm') show(push.confirm, push.hotkeys);
  else if (push.kind === 'confirm-closed') closed(push.confirmId, push.approved, push.reason);
  else if (push.kind === 'snapshot') document.body.classList.toggle('snapshot', push.on);
});
