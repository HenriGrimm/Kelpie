/**
 * First-run onboarding (PLAN §5.12): welcome and privacy, this Mac's tier,
 * models, microphone, Accessibility and Screen Recording for KelpieDriver, a
 * practice task in a sandbox window, then shortcuts, autonomy and the deny
 * list. Finishing sets `onboarded: true`.
 */

import './onboarding.css';

import { formatCombo } from '../../shared/hotkeys.ts';
import type { AppState } from '../../shared/ipc.ts';
import { TIERS } from '../../shared/ipc.ts';
import { $, announce, h, kelpie } from '../shared/bridge.ts';
import { denyList, hotkeyField, pill, segmented } from '../shared/controls.ts';
import { markSvg } from '../shared/mark.ts';
import { driverStatus, grantStatus, micStatus, modelTone, ROLE_NAMES } from '../shared/status.ts';

const side = $('#side');
const stage = $('#stage');
const foot = $('#foot');
const live = $('#live');

let state: AppState | null = null;
let step = 0;
let practiced = false;
let update: ((s: AppState) => void) | null = null;
const visited = new Set<number>([0]);

const CHECK = '<svg viewBox="0 0 12 12"><path d="M2.5 6.3 L5 8.6 L9.6 3.6"/></svg>';

interface Step {
  title: string;
  build: () => { el: HTMLElement; update?: (s: AppState) => void; next?: { label: string; enabled?: (s: AppState) => boolean; skip?: string } };
}

const ICON = {
  local: '<svg viewBox="0 0 20 20"><rect x="2.5" y="3.5" width="15" height="10" rx="1.8"/><path d="M7 17h6M10 13.5V17"/></svg>',
  account: '<svg viewBox="0 0 20 20"><circle cx="10" cy="7" r="3.2"/><path d="M3.8 17c.9-3 3.4-4.6 6.2-4.6s5.3 1.6 6.2 4.6M3 3l14 14"/></svg>',
  control: '<svg viewBox="0 0 20 20"><path d="M10 2.5 16 4.8v4.4c0 3.7-2.6 6.5-6 7.8-3.4-1.3-6-4.1-6-7.8V4.8Z"/><path d="M7.2 10 9.2 12 13 8"/></svg>',
  stop: '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="7.2"/><rect x="7.4" y="7.4" width="5.2" height="5.2" rx="0.8"/></svg>',
};

function hk(s: AppState) {
  return { ptt: formatCombo(s.settings.pushToTalk), entry: formatCombo(s.prefs.entryHotkey), stop: formatCombo(s.settings.stopHotkey) };
}

// ── Steps ───────────────────────────────────────────────────────────────────

const STEPS: Step[] = [
  {
    title: 'Welcome',
    build: () => ({
      el: h(
        'div.hero',
        null,
        h('div.hero-mark', { html: markSvg(), 'aria-hidden': 'true' }),
        h('h1.big', null, 'Meet Kelpie.'),
        h('p.lede', null, 'Say what you want done, and Kelpie does it in your apps, the way you would. It’s quick, it’s careful, and it works for you alone.'),
        h(
          'ul.promises',
          null,
          h('li', null, h('span.ic', { html: ICON.local }), h('div', null, h('b', null, 'Everything stays on this Mac'), h('span', null, 'Speech, screens and models run locally. Nothing is uploaded unless you add a computer of your own.'))),
          h('li', null, h('span.ic', { html: ICON.account }), h('div', null, h('b', null, 'No account, no telemetry'), h('span', null, 'There’s nothing to sign up for, and Kelpie doesn’t phone home.'))),
          h('li', null, h('span.ic', { html: ICON.control }), h('div', null, h('b', null, 'It asks before anything you can’t undo'), h('span', null, 'Sending, deleting and paying always wait for your OK, with the details on a card.'))),
          h('li', null, h('span.ic', { html: ICON.stop }), h('div', null, h('b', null, 'You can always take over'), h('span', null, 'Touch the mouse or keyboard and Kelpie pauses. A shortcut stops it at once.'))),
        ),
      ),
      next: { label: 'Get Started' },
    }),
  },
  {
    title: 'This Mac',
    build: () => {
      const box = h('div.box');
      const calib = h('div.hint', { style: 'margin-top:10px' });
      const el = h(
        'div',
        null,
        h('h1.title', null, 'Here’s what this Mac gets'),
        h('p.lede', null, 'Kelpie picks models that fit your memory and still leave room for your browser, chat and editor.'),
        box,
        h('div.button-row', { style: 'display:flex;gap:8px;margin-top:14px;align-items:center' }, h('button.btn', { type: 'button', onclick: () => { calib.textContent = 'Measuring… about 20 seconds.'; kelpie.send({ type: 'calibrate' }); } }, 'Run a Speed Test'), calib),
      );
      return {
        el,
        update: (s) => {
          const tier = s.calibration?.tier ?? s.status?.tier ?? s.detectedTier;
          const f = TIERS[tier];
          box.replaceChildren(
            h('div.tier', null, h('div.tier-badge', null, f.name.charAt(0)), h('div', null, h('div.tier-name', null, `${f.name} profile`), h('div.tier-meta', null, `${s.memGB} GB memory · ${s.chip}`))),
            h(
              'div.facts-grid',
              null,
              h('div', null, h('small', null, 'Kelpie may use'), h('span', null, f.budget)),
              h('div', null, h('small', null, 'Target speed'), h('span', null, f.targets)),
              h('div', null, h('small', null, 'Pilot'), h('span', null, f.pilot)),
              h('div', null, h('small', null, 'Grounder'), h('span', null, f.grounder)),
              h('div', null, h('small', null, 'Context'), h('span', null, `${f.context} tokens`)),
              h('div', null, h('small', null, 'Download'), h('span', null, f.download)),
            ),
          );
          if (s.calibration) calib.textContent = `Prefill ${s.calibration.prefillTokPerSec ?? '–'} tok/s, decode ${s.calibration.decodeTokPerSec ?? '–'} tok/s.`;
        },
      };
    },
  },
  {
    title: 'Models',
    build: () => {
      const list = h('div.box');
      const btn = h('button.btn.primary', { type: 'button', onclick: () => kelpie.send({ type: 'models.prepare' }) }, 'Download & Prepare') as HTMLButtonElement;
      const note = h('div.hint', { style: 'margin:0' });
      const el = h(
        'div',
        null,
        h('h1.title', null, 'Get the models'),
        h('p.lede', null, 'A one-time download. It continues in the background, so you can keep going.'),
        list,
        h('div', { style: 'display:flex;gap:12px;align-items:center;margin-top:14px' }, btn, note),
      );
      return {
        el,
        update: (s) => {
          const models = s.status?.models ?? [];
          if (!models.length) {
            list.replaceChildren(h('div.model', null, h('div', null, h('div.name', null, 'Waiting for Kelpie’s engine…'), h('div.role', null, s.core.detail ?? 'It reports which models this Mac needs.')), pill('Waiting', 'busy')));
            btn.disabled = true;
            return;
          }
          list.replaceChildren(
            ...models.map((m) => {
              const t = modelTone(m.state);
              const prog = s.modelProgress[m.role];
              const pct = /(\d+)%/.exec(prog?.detail ?? m.detail ?? '')?.[1];
              const busy = m.state === 'downloading' || m.state === 'loading';
              return h(
                'div.model',
                null,
                h('div', null, h('div.name', null, m.name), h('div.role', null, ROLE_NAMES[m.role] ?? m.role)),
                pill(t.text, t.tone),
                busy ? h('div.progress', { class: pct ? '' : 'indeterminate', role: 'progressbar', 'aria-valuenow': pct ?? undefined, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-label': `${m.name} progress` }, h('i', { style: pct ? `width:${pct}%` : '' })) : null,
                busy && prog?.detail ? h('div.detail', null, prog.detail) : null,
              );
            }),
          );
          const ready = models.every((m) => m.state === 'warm' || m.state === 'cold');
          const busy = models.some((m) => m.state === 'downloading' || m.state === 'loading');
          btn.disabled = ready || busy;
          btn.textContent = ready ? 'All Set' : busy ? 'Preparing…' : 'Download & Prepare';
          note.textContent = ready ? 'Models are ready.' : busy ? 'You can continue while this finishes.' : '';
        },
      };
    },
    // next defined by default
  },
  {
    title: 'Microphone',
    build: () => {
      const status = h('div');
      const acts = h('div.acts');
      const el = h(
        'div',
        null,
        h('h1.title', null, 'Let Kelpie hear you'),
        h('p.lede', null, 'Kelpie keeps the microphone on and answers to its name, like a speaker you can talk to. Speech is transcribed on this Mac and never saved; anything not addressed to Kelpie is dropped. You can turn this off in Settings and use a shortcut instead.'),
        h('div.box', null, h('div.perm', { id: 'micperm' }, h('div', null, h('h3', null, 'Microphone'), h('p', null, 'macOS asks once. Choose Allow.')), status, acts)),
      );
      return {
        el,
        update: (s) => {
          const m = micStatus(s.microphone);
          status.replaceChildren(pill(m.text, m.tone));
          $('#micperm', el).classList.toggle('granted', s.microphone === 'granted');
          acts.replaceChildren(
            ...(s.microphone === 'granted'
              ? [h('span.hint', { style: 'margin:0' }, s.settings.alwaysListening ? `Ready. Say “${s.settings.wakeWord}, …” any time.` : `Ready. Press ${hk(s).ptt} any time to talk.`)]
              : s.microphone === 'denied' || s.microphone === 'restricted'
                ? [h('button.btn.primary', { type: 'button', onclick: () => kelpie.send({ type: 'open.privacy', pane: 'microphone' }) }, 'Open Microphone Settings'), h('span.hint', { style: 'margin:0' }, 'Turn on Kelpie, then come back.')]
                : [h('button.btn.primary', { type: 'button', onclick: () => kelpie.send({ type: 'mic.request' }) }, 'Allow Microphone')]),
          );
        },
        next: { label: 'Continue', skip: 'I’ll type instead' },
      };
    },
  },
  {
    title: 'Permissions',
    build: () => {
      const driverRow = h('div');
      const cards = h('div.box');
      const el = h(
        'div',
        null,
        h('h1.title', null, 'Give KelpieDriver its two permissions'),
        h('p.lede', null, 'KelpieDriver is Kelpie’s small, separate helper, and the only part that can see and use your screen. System Settings lists it under “Kelpie”, so that’s the switch to turn on. Kelpie notices the change by itself; you don’t need to quit or restart anything.'),
        driverRow,
        cards,
      );
      const card = (kind: 'accessibility' | 'screenRecording', title: string, why: string, granted: boolean | undefined, locked: boolean) => {
        const g = grantStatus(granted);
        return h(
          'div.perm',
          { class: `${granted ? 'granted' : ''} ${locked ? 'locked' : ''}` },
          h('div', null, h('h3', null, title), h('p', null, why)),
          pill(g.text, g.tone),
          granted
            ? null
            : h(
                'div',
                { style: 'grid-column:1/-1' },
                h('div.acts', null, h('button.btn.primary', { type: 'button', disabled: locked, onclick: () => kelpie.send({ type: 'permissions.request', kind }) }, 'Allow…'), h('button.btn', { type: 'button', onclick: () => kelpie.send({ type: 'open.privacy', pane: kind }) }, 'Open System Settings')),
                h('div.sysrow', { 'aria-hidden': 'true' }, h('span.appicon', { html: markSvg() }), h('span.nm', null, 'Kelpie'), h('span.arrow', null, 'turn this on →'), h('span.fake-switch')),
              ),
        );
      };
      return {
        el,
        update: (s) => {
          const d = driverStatus(s.status, s);
          const connected = s.status?.driver === 'connected';
          driverRow.replaceChildren(
            connected
              ? h('span')
              : h(
                  'div.box',
                  { style: 'margin-bottom:12px' },
                  h('div.perm', null, h('div', null, h('h3', null, 'Set up KelpieDriver'), h('p', null, d.detail || 'Registers the helper so it starts with your Mac.')), pill(d.text, d.tone), s.status && s.status.driver !== 'connecting' ? h('div.acts', null, h('button.btn.primary', { type: 'button', onclick: () => kelpie.send({ type: 'driver.install' }) }, 'Set Up KelpieDriver')) : null),
                ),
          );
          const p = s.status?.permissions ?? undefined;
          cards.replaceChildren(
            card('accessibility', 'Accessibility', 'Lets KelpieDriver read buttons and fields and press them for you.', p?.accessibility, !connected),
            card('screenRecording', 'Screen Recording', 'Lets KelpieDriver see the window it’s working in when there’s no button to read. Kelpie never records video.', p?.screenRecording, !connected || !p?.accessibility),
          );
        },
        next: { label: 'Continue', enabled: (s) => !!s.status?.permissions?.accessibility && !!s.status?.permissions?.screenRecording, skip: 'Do this later' },
      };
    },
  },
  {
    title: 'Practice',
    build: () => {
      const result = h('div.result', { 'aria-live': 'polite' });
      const el = h(
        'div',
        null,
        h('h1.title', null, 'Try a practice run'),
        h('p.lede', null, 'Kelpie opens TextEdit, starts a new document and types a line. Nothing is saved or sent.'),
        h(
          'div.box',
          null,
          h(
            'div.practice',
            null,
            h('button.btn.primary', { type: 'button', onclick: () => kelpie.send({ type: 'sandbox.open' }) }, 'Start the Practice Run'),
            h('p.say', null, h('small', null, 'KELPIE WILL DO'), '“Open TextEdit, start a new document and type: hello from Kelpie”'),
            h('div.howto', { id: 'howto' }),
            result,
          ),
        ),
      );
      return {
        el,
        update: (s) => {
          const k = hk(s);
          $('#howto', el).replaceChildren(
            s.settings.alwaysListening
              ? h('div', null, h('b', null, 'By voice'), `Say “${s.settings.wakeWord}, ” then what you want, and pause. Or press `, h('kbd', null, k.ptt), ' instead of saying the name.')
              : h('div', null, h('b', null, 'By voice'), 'Press ', h('kbd', null, k.ptt), ', say it, and pause.'),
            h('div', null, h('b', null, 'By typing'), 'Press ', h('kbd', null, k.entry), ', type it, press Return.'),
          );
          result.className = `result ${practiced ? 'ok' : ''}`;
          result.textContent = practiced ? '✓ Nicely done. That’s all there is to it.' : 'Watch for Kelpie’s orange cursor.';
        },
        next: { label: 'Continue', skip: 'Skip practice' },
      };
    },
  },
  {
    title: 'Make It Yours',
    build: () => {
      const s = state!;
      const ptt = hotkeyField({ label: 'Talk to Kelpie', hint: 'Press to start talking, press again to send.', value: s.settings.pushToTalk, onChange: (v) => kelpie.send({ type: 'settings.set', patch: { pushToTalk: v } }) });
      const entry = hotkeyField({ label: 'Type a task', value: s.prefs.entryHotkey, onChange: (v) => kelpie.send({ type: 'prefs.set', patch: { entryHotkey: v } }) });
      const autonomy = segmented({
        label: 'How much Kelpie does on its own',
        value: s.settings.autonomy,
        options: [
          { value: 'ask', label: 'Ask first' },
          { value: 'auto', label: 'Auto' },
          { value: 'full', label: 'Full' },
        ],
        hint: 'Auto goes ahead with safe steps and asks before notable changes. Sending, deleting and paying always need your OK.',
        onChange: (v) => kelpie.send({ type: 'settings.set', patch: { autonomy: v } }),
      });
      const deny = denyList({ value: s.settings.denyApps, onChange: (ids) => kelpie.send({ type: 'settings.set', patch: { denyApps: ids } }) });
      const el = h(
        'div',
        null,
        h('h1.title', null, 'Make it yours'),
        h('p.lede', null, 'You can change all of this later in Settings.'),
        h('h2.group', null, 'Shortcuts'),
        h('div.box', null, ptt.el, entry.el),
        h('h2.group', null, 'Autonomy'),
        h('div.box', null, autonomy.el),
        h('h2.group', null, 'Apps Kelpie won’t touch'),
        h('div.box', null, deny.el),
      );
      return {
        el,
        update: (st) => {
          ptt.set(st.settings.pushToTalk);
          entry.set(st.prefs.entryHotkey);
          autonomy.set(st.settings.autonomy);
        },
        next: { label: 'Start Using Kelpie' },
      };
    },
  },
];

// ── Shell ───────────────────────────────────────────────────────────────────

function drawSide(): void {
  const items = STEPS.map((s, i) => {
    const done = visited.has(i + 1) || (i < step);
    const btn = h(
      'button',
      { type: 'button', class: done && i !== step ? 'done' : '', disabled: !visited.has(i) && i > step, onclick: () => go(i) },
      h('span.n', { html: done && i !== step ? CHECK : String(i + 1) }),
      s.title,
    );
    if (i === step) btn.setAttribute('aria-current', 'step');
    return h('li', null, btn);
  });
  side.replaceChildren(
    h('div.brand', null, h('div.logo', { html: markSvg() }), h('div', null, h('b', null, 'Kelpie'), h('small', null, 'Setup'))),
    h('ol.steps-nav', null, ...items),
    h('div.spacer'),
    h('div.side-foot', null, 'Kelpie runs locally. You can rerun setup any time from Settings.'),
  );
}

function drawFoot(next?: Next): void {
  const n = next ?? { label: 'Continue' };
  const enabled = !n.enabled || (state ? n.enabled(state) : false);
  const last = step === STEPS.length - 1;
  const parts: (HTMLElement | null)[] = [
    step > 0 ? h('button.btn.ghost', { type: 'button', onclick: () => go(step - 1) }, 'Back') : h('span'),
    h('div.spacer'),
    n.skip && !enabled ? h('button.btn.ghost', { type: 'button', onclick: () => go(step + 1) }, n.skip) : null,
    h(
      'button.btn.primary.large',
      {
        type: 'button',
        id: 'next',
        disabled: !enabled,
        onclick: () => {
          if (last) kelpie.send({ type: 'onboarding.finish' });
          else go(step + 1);
        },
      },
      n.label,
    ),
  ];
  foot.replaceChildren(...parts.filter((p): p is HTMLElement => !!p));
}

type Next = { label: string; enabled?: (s: AppState) => boolean; skip?: string };
let currentNext: Next | undefined;

function go(i: number): void {
  step = Math.max(0, Math.min(STEPS.length - 1, i));
  visited.add(step);
  const built = STEPS[step]!.build();
  update = built.update ?? null;
  currentNext = built.next;
  if (state) update?.(state);
  built.el.classList.add('fade-in');
  stage.replaceChildren(built.el);
  stage.scrollTop = 0;
  drawSide();
  drawFoot(built.next);
  stage.focus();
  announce(live, `Step ${step + 1} of ${STEPS.length}: ${STEPS[step]!.title}`);
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'w' && e.metaKey) kelpie.send({ type: 'window.close' });
});

void kelpie.invoke({ type: 'state.get' }).then((s) => {
  state = s;
  go(step);
});

kelpie.on((push) => {
  if (push.kind === 'state') {
    state = push.state;
    update?.(push.state);
    drawFoot(currentNext);
  } else if (push.kind === 'sandbox-result') {
    practiced = practiced || push.ok;
    if (state) update?.(state);
    if (push.ok) announce(live, 'Practice task done.');
  } else if (push.kind === 'onboarding-step') {
    go(push.step);
  } else if (push.kind === 'snapshot') {
    document.body.classList.toggle('snapshot', push.on);
  }
});
