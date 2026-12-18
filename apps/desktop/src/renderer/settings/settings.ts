/**
 * Settings: every field of core's Settings, the app's own shortcut, and live
 * status (engine, driver, permissions, models, tier) with fixes.
 */

import './settings.css';

import type { Settings, TierId } from '@kelpie/protocol';

import { formatCombo } from '../../shared/hotkeys.ts';
import type { AppState } from '../../shared/ipc.ts';
import { isWindows, thisComputer } from '../../shared/platform.ts';
import { TIER_ORDER, TIERS, tiersUpTo } from '../../shared/ipc.ts';
import { $, h, isCloseShortcut, kelpie } from '../shared/bridge.ts';
import { denyList, hotkeyField, pill, segmented, toggle } from '../shared/controls.ts';
import { markSvg } from '../shared/mark.ts';
import { coreStatusText, driverStatus, grantStatus, micStatus, modelTone, ROLE_NAMES, updateStatus } from '../shared/status.ts';

interface Section {
  id: string;
  title: string;
  icon: string;
  build: () => { el: HTMLElement; update: (s: AppState) => void };
}

const side = $('#side');
const content = $('#content');
let state: AppState | null = null;
let current: { id: string; update: (s: AppState) => void } | null = null;

const ICONS = {
  general: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="2.3"/><path d="M8 1.8v1.6M8 12.6v1.6M14.2 8h-1.6M3.4 8H1.8M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1M12.4 12.4l-1.1-1.1M4.7 4.7 3.6 3.6"/></svg>',
  shortcuts: '<svg viewBox="0 0 16 16"><rect x="1.8" y="4" width="12.4" height="8.4" rx="1.8"/><path d="M4.5 6.6h.01M7 6.6h.01M9.5 6.6h.01M12 6.6h.01M5 9.6h6"/></svg>',
  privacy: '<svg viewBox="0 0 16 16"><path d="M8 1.8 13.2 3.8v3.8c0 3.2-2.2 5.6-5.2 6.7-3-1.1-5.2-3.5-5.2-6.7V3.8Z"/><path d="m5.8 8 1.6 1.6L10.4 6.4"/></svg>',
  models: '<svg viewBox="0 0 16 16"><rect x="4" y="4" width="8" height="8" rx="1.5"/><path d="M6 1.8V4M10 1.8V4M6 12v2.2M10 12v2.2M1.8 6H4M1.8 10H4M12 6h2.2M12 10h2.2"/></svg>',
  status: '<svg viewBox="0 0 16 16"><path d="M1.8 8.4h2.6l1.8-4.6 3.4 8.4 1.8-3.8h2.8"/></svg>',
};

function set(patch: Partial<Settings>): void {
  kelpie.send({ type: 'settings.set', patch });
}

function group(title: string, ...children: (HTMLElement | null)[]): HTMLElement[] {
  return [h('h2.group', null, title), h('div.box', null, ...children)];
}

// ── General ─────────────────────────────────────────────────────────────────

function general(): { el: HTMLElement; update: (s: AppState) => void } {
  const s = state!;
  const autonomy = segmented({
    label: 'How much Kelpie does on its own',
    value: s.settings.autonomy,
    vertical: true,
    options: [
      { value: 'ask', label: 'Ask', hint: 'Shows a card before anything that changes something.' },
      { value: 'auto', label: 'Auto (recommended)', hint: 'Goes ahead with safe steps. Asks before notable changes, sending, deleting or paying.' },
      { value: 'full', label: 'Full', hint: 'Never asks. Sends, deletes and pays on its own; everything is in the activity log. It still refuses passwords and security settings.' },
    ],
    onChange: (v) => set({ autonomy: v }),
  });
  const speed = segmented({
    label: 'Speed',
    hint: 'Deliberate looks twice before acting; Fast batches steps.',
    value: s.settings.speed,
    options: [
      { value: 'deliberate', label: 'Deliberate' },
      { value: 'balanced', label: 'Balanced' },
      { value: 'fast', label: 'Fast' },
    ],
    onChange: (v) => set({ speed: v }),
  });
  const listen = toggle({
    label: 'Always listening',
    hint: `The microphone stays on and Kelpie answers to its name. Speech is transcribed on ${thisComputer()} and never saved; anything not addressed to Kelpie is dropped.`,
    checked: s.settings.alwaysListening,
    onChange: (on) => set({ alwaysListening: on }),
  });
  const wakeInput = h('input.input', { type: 'text', value: s.settings.wakeWord, maxlength: '32', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Name Kelpie answers to' }) as HTMLInputElement;
  const commitWake = (): void => {
    const v = wakeInput.value.trim();
    if (v && v !== state!.settings.wakeWord) set({ wakeWord: v });
    else wakeInput.value = state!.settings.wakeWord;
  };
  wakeInput.addEventListener('change', commitWake);
  wakeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') wakeInput.blur();
    if (e.key === 'Escape') {
      wakeInput.value = state!.settings.wakeWord;
      wakeInput.blur();
    }
  });
  const wakeHintText = (n: string): string => `Start with it: “${n}, open Safari” or “Hey ${n} … ”. Pause when you’re done; there’s no button to press. A short, distinctive name works best.`;
  const wakeHint = h('div.hint', null, wakeHintText(s.settings.wakeWord));
  const wake = h(
    'div.row',
    null,
    h('div.row-text', null, h('div.label', null, 'Name'), wakeHint),
    wakeInput,
  );
  const speak = toggle({ label: 'Speak results', hint: 'Read the summary aloud with the system voice.', checked: s.settings.speakResults, onChange: (on) => set({ speakResults: on }) });
  const cursor = toggle({ label: 'Show Kelpie’s cursor', hint: 'Kelpie’s own pointer glides to what it’s about to click. It never moves yours.', checked: s.settings.showAgentCursor, onChange: (on) => set({ showAgentCursor: on }) });
  const login = toggle({ label: 'Open at login', checked: s.openAtLogin, onChange: (on) => kelpie.send({ type: 'login.set', on }) });
  const autoUpdate = toggle({
    label: 'Check for updates automatically',
    hint: `Kelpie asks GitHub for new releases when it starts and every few hours, and sends nothing about you or ${thisComputer()}. Updates download in the background and install when Kelpie restarts. Turn this off and Kelpie only checks when you ask.`,
    checked: s.prefs.autoUpdate,
    onChange: (on) => kelpie.send({ type: 'prefs.set', patch: { autoUpdate: on } }),
  });
  const updateRow = h('div.row.status-row');
  const drawUpdate = (st: AppState): void => {
    const u = st.update;
    const info = updateStatus(u);
    const btn = (text: string, onclick: () => void, disabled = false) => h('button.btn', { type: 'button', onclick, ...(disabled ? { disabled: 'true' } : {}) }, text);
    const actions: HTMLElement[] = [];
    if (u.version && (u.state === 'downloading' || u.state === 'ready')) actions.push(btn('What’s New', () => kelpie.send({ type: 'update.notes' })));
    if (u.state === 'ready') actions.push(btn(u.installQueued ? 'Cancel Restart' : 'Restart to Update', () => kelpie.send({ type: 'update.install' })));
    else if (u.state !== 'unsupported') actions.push(btn('Check Now', () => kelpie.send({ type: 'update.check' }), u.state === 'checking' || u.state === 'downloading'));
    updateRow.replaceChildren(
      h('div.row-text', null, h('div.label', null, `Kelpie ${st.version}`), h('div.hint', { role: 'status' }, info.detail)),
      h('div.actions', null, ...actions, pill(info.text, info.tone)),
    );
  };
  const el = h(
    'div',
    null,
    h('h1.title', null, 'General'),
    h('p.lede', null, `Kelpie works in your apps the way you would, on ${thisComputer()} only. These choices change how often it checks with you.`),
    ...group('Autonomy', autonomy.el),
    ...group('Voice', listen.el, wake),
    ...group('Behavior', speed.el, speak.el, cursor.el, login.el),
    ...group('Updates', autoUpdate.el, updateRow),
  );
  return {
    el,
    update: (st) => {
      autonomy.set(st.settings.autonomy);
      speed.set(st.settings.speed);
      listen.set(st.settings.alwaysListening);
      if (document.activeElement !== wakeInput) wakeInput.value = st.settings.wakeWord;
      wakeHint.textContent = wakeHintText(st.settings.wakeWord);
      speak.set(st.settings.speakResults);
      cursor.set(st.settings.showAgentCursor);
      login.set(st.openAtLogin);
      autoUpdate.set(st.prefs.autoUpdate);
      drawUpdate(st);
    },
  };
}

// ── Shortcuts ───────────────────────────────────────────────────────────────

function shortcuts(): { el: HTMLElement; update: (s: AppState) => void } {
  const s = state!;
  const others = (except: string) => () => {
    const st = state!;
    const all: Record<string, string> = { ptt: st.settings.pushToTalk, stop: st.settings.stopHotkey, approve: st.settings.approveHotkey, entry: st.prefs.entryHotkey };
    return Object.entries(all)
      .filter(([k]) => k !== except)
      .map(([, v]) => v);
  };
  const ptt = hotkeyField({ label: 'Talk to Kelpie', hint: 'Talk without saying the name. A pause sends; press again to send right away.', value: s.settings.pushToTalk, onChange: (v) => set({ pushToTalk: v }), conflictsWith: others('ptt') });
  const entry = hotkeyField({ label: 'Type a task', hint: 'Opens a box at the top of the screen.', value: s.prefs.entryHotkey, onChange: (v) => kelpie.send({ type: 'prefs.set', patch: { entryHotkey: v } }), conflictsWith: others('entry') });
  const stop = hotkeyField({ label: 'Stop', hint: 'Works even while another app holds secure input. Active only during tasks.', value: s.settings.stopHotkey, onChange: (v) => set({ stopHotkey: v }), conflictsWith: others('stop') });
  const approve = hotkeyField({ label: 'Approve', hint: 'Only active while a confirmation card is showing. Plain Return never approves.', value: s.settings.approveHotkey, onChange: (v) => set({ approveHotkey: v }), conflictsWith: others('approve') });
  const errs = h('div');
  const el = h(
    'div',
    null,
    h('h1.title', null, 'Shortcuts'),
    h('p.lede', null, isWindows() ? 'Global shortcuts work from any app. Each needs Ctrl (or the Windows key), so it can’t fire while you type.' : 'Global shortcuts work from any app. macOS doesn’t allow shortcuts that use only Option or Shift, so each needs ⌃ or ⌘.'),
    errs,
    ...group('Voice and text', ptt.el, entry.el),
    ...group('While Kelpie works', stop.el, approve.el),
  );
  return {
    el,
    update: (st) => {
      ptt.set(st.settings.pushToTalk);
      entry.set(st.prefs.entryHotkey);
      stop.set(st.settings.stopHotkey);
      approve.set(st.settings.approveHotkey);
      errs.replaceChildren(
        ...(st.hotkeyErrors.filter((e) => e === 'entry').length
          ? [h('div.box', null, h('div.row', null, h('div.row-text', null, h('div.label', null, `${formatCombo(st.prefs.entryHotkey)} is taken by another app`), h('div.hint', null, 'Pick a different shortcut for typing a task.')), pill('Conflict', 'warn')))]
          : []),
      );
    },
  };
}

// ── Privacy & Safety ────────────────────────────────────────────────────────

function schemeEditor(value: string[], onChange: (v: string[]) => void): { el: HTMLElement; set: (v: string[]) => void } {
  let list = [...value];
  const chips = h('div.chips', { role: 'list', 'aria-label': 'Extra URL schemes' });
  const input = h('input.input', { type: 'text', placeholder: 'e.g. slack', 'aria-label': 'Add a URL scheme', spellcheck: 'false' }) as HTMLInputElement;
  const draw = () => {
    chips.replaceChildren(
      ...['http', 'https', 'mailto'].map((s) => h('span.chip', { role: 'listitem', title: 'Always allowed' }, `${s}:`, h('span', { style: 'width:6px' }))),
      ...list.map((s) =>
        h(
          'span.chip',
          { role: 'listitem' },
          `${s}:`,
          h('button', {
            type: 'button',
            'aria-label': `Remove ${s}`,
            onclick: () => {
              list = list.filter((x) => x !== s);
              draw();
              onChange(list);
            },
            html: '&times;',
          }),
        ),
      ),
      input,
    );
  };
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ',') return;
    e.preventDefault();
    const v = input.value.trim().toLowerCase().replace(/:.*$/, '');
    if (/^[a-z][a-z0-9+.-]{0,40}$/.test(v) && !['http', 'https', 'mailto', 'javascript', 'file', 'data'].includes(v) && !list.includes(v)) {
      list = [...list, v];
      onChange(list);
    }
    input.value = '';
    draw();
    input.focus();
  });
  draw();
  return {
    el: h('div.field', null, h('div.field-head', null, h('div.field-label', null, 'Links Kelpie may open'), h('div.hint', null, 'Kelpie refuses other link types, like app-specific URL schemes, unless you add them here.')), chips),
    set: (v) => {
      if (document.activeElement === input) return;
      list = [...v];
      draw();
    },
  };
}

function privacy(): { el: HTMLElement; update: (s: AppState) => void } {
  const s = state!;
  const deny = denyList({ value: s.settings.denyApps, onChange: (ids) => set({ denyApps: ids }) });
  const schemes = schemeEditor(s.settings.allowedUrlSchemes, (v) => set({ allowedUrlSchemes: v }));
  const memory = toggle({ label: 'Remember how I work', hint: `People, folders and preferences, stored on ${thisComputer()} with local embeddings.`, checked: s.settings.memoryEnabled, onChange: (on) => set({ memoryEnabled: on }) });
  const days = h('input.input.num', { type: 'number', min: '1', max: '365', step: '1', id: 'audit-days', 'aria-describedby': 'audit-hint' }) as HTMLInputElement;
  days.value = String(s.settings.auditRetentionDays);
  days.addEventListener('change', () => {
    const n = Math.max(1, Math.min(365, Math.round(Number(days.value) || 30)));
    days.value = String(n);
    set({ auditRetentionDays: n });
  });
  const audit = h('div.row', null, h('div.row-text', null, h('label', { for: 'audit-days' }, 'Keep the activity log for'), h('div.hint', { id: 'audit-hint' }, `Encrypted on ${thisComputer()}. It never contains passwords or screenshots.`)), h('div', { style: 'display:flex;align-items:center;gap:8px' }, days, h('span.hint', { style: 'margin:0' }, 'days')));
  const el = h(
    'div',
    null,
    h('h1.title', null, 'Privacy & Safety'),
    h('p.lede', null, `Nothing leaves ${thisComputer()} unless you set up a model on another computer. Kelpie’s safety checks are rules, not model guesses.`),
    h('h2.group', null, 'Always off limits'),
    h(
      'div.box',
      null,
      h(
        'div.floor',
        null,
        h('span', { html: ICONS.privacy }),
        h('div', null, isWindows() ? 'Password managers and Credential Manager, password fields, UAC and sign-in prompts, Windows Security, and Kelpie’s own files. Kelpie refuses these even if asked, and so does KelpieDriver.' : 'Password managers and Keychain, password fields, macOS security and privacy prompts, Login Items, and Kelpie’s own files. Kelpie refuses these even if asked, and so does KelpieDriver.'),
      ),
    ),
    h('h2.group', null, 'Apps Kelpie won’t touch'),
    h('div.box', null, deny.el),
    ...group('Links and memory', schemes.el, memory.el, audit),
  );
  return {
    el,
    update: (st) => {
      deny.set(st.settings.denyApps);
      schemes.set(st.settings.allowedUrlSchemes);
      memory.set(st.settings.memoryEnabled);
      if (document.activeElement !== days) days.value = String(st.settings.auditRetentionDays);
    },
  };
}

// ── Models ──────────────────────────────────────────────────────────────────

function models(): { el: HTMLElement; update: (s: AppState) => void } {
  const tierBox = h('div.box');
  const modelBox = h('div.box');
  const tierSel = h('select.input', { id: 'tier', 'aria-label': 'Profile' }) as HTMLSelectElement;
  let tierFor: TierId | null = null;
  const fillTiers = (best: TierId): void => {
    if (tierFor === best) return;
    tierFor = best;
    const ok = new Set(tiersUpTo(best));
    tierSel.replaceChildren(
      h('option', { value: '' }, `Automatic: ${TIERS[best].name}, the best for ${thisComputer()}`),
      ...TIER_ORDER.map((t) =>
        h('option', ok.has(t) ? { value: t } : { value: t, disabled: 'true' }, ok.has(t) ? `${TIERS[t].name}: ${TIERS[t].download} download${t === best ? '' : ', lighter'}` : `${TIERS[t].name}: needs ${TIERS[t].ram}`),
      ),
    );
  };
  tierSel.addEventListener('change', () => set({ tierOverride: (tierSel.value || null) as TierId | null }));

  // Endpoint
  const ep = state!.settings.endpoint;
  const epToggle = toggle({
    label: 'Use a model on another computer',
    hint: 'Any OpenAI-compatible server on your network, such as LM Studio or Minnow. Screens go only to the address you enter.',
    checked: !!ep,
    onChange: (on) => {
      epFields.hidden = !on;
      if (!on) set({ endpoint: null });
    },
  });
  const url = h('input.input.wide', { type: 'url', id: 'ep-url', placeholder: 'http://studio.local:1234/v1', spellcheck: 'false', value: ep?.url ?? '' }) as HTMLInputElement;
  const model = h('input.input.wide', { type: 'text', id: 'ep-model', placeholder: 'qwen3.6-35b-a3b', spellcheck: 'false', value: ep?.model ?? '' }) as HTMLInputElement;
  const keyRef = h('input.input.wide', { type: 'text', id: 'ep-key', placeholder: isWindows() ? 'Credential name (optional)' : 'Keychain item name (optional)', spellcheck: 'false', value: ep?.apiKeyRef ?? '' }) as HTMLInputElement;
  const role = h('select.input', { id: 'ep-role' }, h('option', { value: 'escalation' }, 'When the local model is stuck'), h('option', { value: 'primary' }, 'For everything')) as HTMLSelectElement;
  role.value = ep?.role ?? 'escalation';
  const epErr = h('div.field-error', { role: 'alert' });
  const save = h('button.btn.primary.save', {
    type: 'button',
    onclick: () => {
      if (!/^https?:\/\/.+/i.test(url.value.trim())) {
        epErr.textContent = 'Enter a full address starting with http:// or https://';
        return;
      }
      if (!model.value.trim()) {
        epErr.textContent = 'Enter the model name the server uses.';
        return;
      }
      epErr.textContent = '';
      set({ endpoint: { url: url.value.trim(), model: model.value.trim(), role: role.value as 'escalation' | 'primary', ...(keyRef.value.trim() ? { apiKeyRef: keyRef.value.trim() } : {}) } });
      save.textContent = 'Saved';
      window.setTimeout(() => (save.textContent = 'Save'), 1400);
    },
  }, 'Save');
  const epFields = h(
    'div.endpoint',
    { hidden: !ep },
    h('label', { for: 'ep-url' }, 'Address'),
    url,
    h('label', { for: 'ep-model' }, 'Model'),
    model,
    h('label', { for: 'ep-key' }, 'API key'),
    keyRef,
    h('label', { for: 'ep-role' }, 'Use it'),
    role,
    h('span'),
    epErr,
    save,
  );

  const calib = h('div.hint');
  const el = h(
    'div',
    null,
    h('h1.title', null, 'Models'),
    h('p.lede', null, `Kelpie picks models that fit ${thisComputer()}’s memory and leaves room for your apps.`),
    h('h2.group', null, isWindows() ? 'This PC' : 'This Mac'),
    tierBox,
    h('div.box', { style: 'margin-top:10px' }, h('div.row', null, h('div.row-text', null, h('label', { for: 'tier' }, 'Profile'), h('div.hint', null, `Automatic picks the most capable profile ${thisComputer()} runs well. A lighter one leaves more memory for your other apps and answers a little less cleverly. If its model isn’t on ${thisComputer()} yet, it downloads when you pick it.`)), tierSel)),
    h('h2.group', null, 'Models'),
    modelBox,
    h('div.button-row', null, h('button.btn', { type: 'button', onclick: () => kelpie.send({ type: 'models.prepare' }) }, 'Download & Prepare'), h('button.btn', { type: 'button', onclick: () => { calib.textContent = 'Measuring… about 20 seconds.'; kelpie.send({ type: 'calibrate' }); } }, 'Run Speed Test'), calib),
    h('h2.group', null, 'Another computer'),
    h('div.box', null, epToggle.el, epFields),
  );
  return {
    el,
    update: (st) => {
      const tier = st.status?.tier ?? st.detectedTier;
      const f = TIERS[tier];
      tierBox.replaceChildren(
        h('div.tier-head', null, h('b', null, `${f.name}`), h('span', null, `${st.memGB} GB · ${st.chip}`)),
        h(
          'dl.tier-card',
          null,
          h('dt', null, 'Kelpie may use'),
          h('dd', null, f.budget),
          h('dt', null, 'Pilot'),
          h('dd', null, f.pilot),
          h('dt', null, 'Grounder'),
          h('dd', null, f.grounder),
          h('dt', null, 'Context'),
          h('dd', null, f.context),
          h('dt', null, 'Download'),
          h('dd', null, f.download),
        ),
      );
      fillTiers(st.detectedTier);
      if (document.activeElement !== tierSel) tierSel.value = st.settings.tierOverride ?? '';
      const list = st.status?.models ?? [];
      modelBox.replaceChildren(
        ...(list.length
          ? list.map((m) => {
              const t = modelTone(m.state);
              const prog = st.modelProgress[m.role];
              return h('div.models-row', null, h('div', null, h('div.name', null, m.name), h('div.role', null, ROLE_NAMES[m.role] ?? m.role)), pill(t.text, t.tone), m.detail || (prog?.detail && m.state !== 'warm') ? h('div.detail', null, m.detail ?? prog?.detail ?? '') : null);
            })
          : [h('div.row', null, h('div.row-text', null, h('div.label', null, 'No model information yet'), h('div.hint', null, 'Kelpie’s engine reports its models once it’s running.')))]),
      );
      if (st.calibration) {
        const c = st.calibration;
        calib.textContent = `Prefill ${c.prefillTokPerSec ?? '–'} tok/s · decode ${c.decodeTokPerSec ?? '–'} tok/s → ${TIERS[c.tier].name}`;
      }
    },
  };
}

// ── Status ──────────────────────────────────────────────────────────────────

function status(): { el: HTMLElement; update: (s: AppState) => void } {
  const box = h('div.box');
  const el = h(
    'div',
    null,
    h('h1.title', null, 'Status'),
    h('p.lede', null, isWindows() ? 'KelpieDriver is the small helper that reads and uses your apps’ controls. Kelpie’s engine starts it; there are no permissions to give.' : 'KelpieDriver is the small helper that uses Accessibility and Screen Recording. System Settings lists it under “Kelpie”, so that’s the switch to turn on.'),
    box,
    h(
      'div.button-row',
      null,
      h('button.btn', { type: 'button', onclick: () => kelpie.send({ type: 'open.logs' }) }, 'Open Logs'),
      h(
        'button.btn',
        {
          type: 'button',
          onclick: (e: Event) => {
            kelpie.send({ type: 'diagnostics.copy' });
            const b = e.currentTarget as HTMLButtonElement;
            b.textContent = 'Copied';
            window.setTimeout(() => (b.textContent = 'Copy Diagnostics'), 1400);
          },
        },
        'Copy Diagnostics',
      ),
      h('button.btn', { type: 'button', onclick: () => kelpie.send({ type: 'core.restart' }) }, 'Restart Engine'),
      h('button.btn', { type: 'button', onclick: () => kelpie.send({ type: 'onboarding.open' }) }, 'Run Setup Again'),
    ),
  );
  const row = (label: string, hint: string, p: HTMLElement, ...actions: (HTMLElement | null)[]) =>
    h('div.row.status-row', null, h('div.row-text', null, h('div.label', null, label), hint ? h('div.hint', null, hint) : null), h('div.actions', null, ...actions.filter(Boolean), p));
  const btn = (text: string, onclick: () => void) => h('button.btn', { type: 'button', onclick }, text);
  return {
    el,
    update: (st) => {
      const s = st.status;
      const core = coreStatusText(st);
      const drv = driverStatus(s, st);
      const ax = grantStatus(s?.permissions?.accessibility);
      const sr = grantStatus(s?.permissions?.screenRecording);
      const mic = micStatus(st.microphone);
      const voice = s?.voice === 'ready' ? { text: 'Ready', tone: 'ok' as const } : s?.voice === 'error' ? { text: 'Error', tone: 'bad' as const } : { text: 'Not installed', tone: 'idle' as const };
      const tier = s?.tier ?? st.detectedTier;
      box.replaceChildren(
        row('Kelpie’s engine', st.core.detail ?? `Version ${st.version}`, pill(core.text, core.tone), st.core.state === 'failed' ? btn('Restart', () => kelpie.send({ type: 'core.restart' })) : null),
        row('KelpieDriver', drv.detail, pill(drv.text, drv.tone), s && s.driver !== 'connected' && s.driver !== 'connecting' ? btn('Set Up', () => kelpie.send({ type: 'driver.install' })) : null),
        // Windows has no Accessibility or Screen Recording grants.
        ...(isWindows()
          ? []
          : [
              row('Accessibility', 'Lets KelpieDriver read and press controls.', pill(ax.text, ax.tone), s?.permissions && !s.permissions.accessibility ? btn('Allow…', () => kelpie.send({ type: 'permissions.request', kind: 'accessibility' })) : null),
              row('Screen Recording', 'Lets KelpieDriver see the window it’s working in.', pill(sr.text, sr.tone), s?.permissions && !s.permissions.screenRecording ? btn('Allow…', () => kelpie.send({ type: 'permissions.request', kind: 'screenRecording' })) : null),
            ]),
        row('Microphone', 'Always on while “Always listening” is on; otherwise only after you press the talk shortcut.', pill(mic.text, mic.tone), st.microphone === 'not-determined' ? btn('Allow…', () => kelpie.send({ type: 'mic.request' })) : st.microphone === 'denied' ? btn('Open Settings', () => kelpie.send({ type: 'open.privacy', pane: 'microphone' })) : null),
        row('Speech recognition', '', pill(voice.text, voice.tone)),
        row('Profile', `${st.memGB} GB memory`, pill(TIERS[tier].name, 'idle')),
      );
    },
  };
}

const SECTIONS: Section[] = [
  { id: 'general', title: 'General', icon: ICONS.general, build: general },
  { id: 'shortcuts', title: 'Shortcuts', icon: ICONS.shortcuts, build: shortcuts },
  { id: 'privacy', title: 'Privacy & Safety', icon: ICONS.privacy, build: privacy },
  { id: 'models', title: 'Models', icon: ICONS.models, build: models },
  { id: 'status', title: 'Status', icon: ICONS.status, build: status },
];

function navigate(id: string): void {
  const section = SECTIONS.find((s) => s.id === id) ?? SECTIONS[0]!;
  for (const b of Array.from(side.querySelectorAll<HTMLButtonElement>('.nav'))) {
    if (b.dataset.id === section.id) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  if (!state) return;
  const built = section.build();
  built.update(state);
  built.el.classList.add('fade-in');
  content.replaceChildren(built.el);
  ($('#pane') as HTMLElement).scrollTop = 0;
  current = { id: section.id, update: built.update };
  document.title = `${section.title} – Kelpie`;
}

function buildSide(): void {
  side.append(
    h('div.brand', null, h('div.logo', { html: markSvg() }), h('div', null, h('b', null, 'Kelpie'), h('small', { id: 'ver' }, ''))),
    ...SECTIONS.map((s) => h('button.nav', { type: 'button', 'data-id': s.id, onclick: () => navigate(s.id) }, h('span', { html: s.icon, 'aria-hidden': 'true' }), s.title)),
  );
  side.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const buttons = Array.from(side.querySelectorAll<HTMLButtonElement>('.nav'));
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    const next = buttons[(i + (e.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]!;
    next.focus();
    navigate(next.dataset.id!);
  });
}

window.addEventListener('keydown', (e) => {
  if (isCloseShortcut(e)) kelpie.send({ type: 'window.close' });
});

buildSide();
void kelpie.invoke({ type: 'state.get' }).then((s) => {
  state = s;
  $('#ver').textContent = s.mock ? `${s.version} · demo` : s.version;
  if (!current) navigate('general');
});

kelpie.on((push) => {
  if (push.kind === 'state') {
    state = push.state;
    current?.update(push.state);
  } else if (push.kind === 'settings-section') {
    navigate(push.section);
  } else if (push.kind === 'snapshot') {
    document.body.classList.toggle('snapshot', push.on);
  }
});
