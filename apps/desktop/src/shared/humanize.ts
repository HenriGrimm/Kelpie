/**
 * Plain words for the action DSL (PLAN §5.4), for the HUD and VoiceOver:
 * `set #17 "Q4 report"` → Filling in “Q4 report”.
 *
 * `label` is what the element is called when core knows it (the overlay
 * cursor label or the step detail), so `press #42` can read “Clicking Send”.
 */

import { formatCombo } from './hotkeys.ts';

const KNOWN_APPS: Record<string, string> = {
  'com.apple.mail': 'Mail',
  'com.apple.notes': 'Notes',
  'com.apple.safari': 'Safari',
  'com.google.chrome': 'Chrome',
  'company.thebrowser.browser': 'Arc',
  'org.mozilla.firefox': 'Firefox',
  'com.tinyspeck.slackmacgap': 'Slack',
  'com.apple.finder': 'Finder',
  'com.apple.mobilesms': 'Messages',
  'com.apple.ical': 'Calendar',
  'com.apple.reminders': 'Reminders',
  'com.apple.textedit': 'TextEdit',
  'com.apple.systempreferences': 'System Settings',
  'com.apple.music': 'Music',
  'com.spotify.client': 'Spotify',
  'com.microsoft.vscode': 'VS Code',
  'com.apple.preview': 'Preview',
  'com.apple.photos': 'Photos',
  'com.apple.iwork.pages': 'Pages',
  'com.apple.iwork.numbers': 'Numbers',
  'com.apple.iwork.keynote': 'Keynote',
  'com.apple.terminal': 'Terminal',
  'com.microsoft.outlook': 'Outlook',
  'com.microsoft.word': 'Word',
  'com.microsoft.excel': 'Excel',
  'com.figma.desktop': 'Figma',
  'notion.id': 'Notion',
  'com.linear': 'Linear',
  'us.zoom.xos': 'Zoom',
  'com.apple.facetime': 'FaceTime',
  'com.apple.maps': 'Maps',
};

export function appNameFromBundleId(bundleId: string): string {
  const known = KNOWN_APPS[bundleId.toLowerCase()];
  if (known) return known;
  const last = bundleId.split('.').pop() ?? bundleId;
  return last.charAt(0).toUpperCase() + last.slice(1);
}

/** Split a DSL line into words, keeping quoted strings whole (unquoted). */
export function tokenize(line: string): string[] {
  const out: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2]!);
  return out;
}

function q(text: string, max = 48): string {
  const t = text.length > max ? `${text.slice(0, max - 1)}…` : text;
  return `“${t}”`;
}

function host(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol === 'mailto:') return `an email to ${u.pathname}`;
    return u.hostname.replace(/^www\./, '') || url;
  } catch {
    return url;
  }
}

function target(ref: string | undefined, label: string | undefined, fallback: string): string {
  if (label) return q(label, 40);
  if (ref && !ref.startsWith('#')) return q(ref, 40);
  return fallback;
}

export function humanizeAction(line: string, label?: string): string {
  const words = tokenize(line.trim());
  const verb = (words[0] ?? '').toLowerCase();
  const a = words[1];
  const b = words[2];
  switch (verb) {
    case 'press':
      return `Clicking ${target(a, label, 'a button')}`;
    case 'click':
      if (a && /^-?\d+,-?\d+$/.test(a)) return label ? `Clicking ${q(label, 40)}` : 'Clicking on the screen';
      return `Clicking ${target(a, label, 'on the screen')}`;
    case 'set':
      return b !== undefined ? `Filling in ${q(b)}${label ? ` in ${label}` : ''}` : 'Filling in a field';
    case 'type':
      return a !== undefined ? `Typing ${q(a)}` : 'Typing';
    case 'key':
      return a ? `Pressing ${formatCombo(a)}` : 'Pressing a key';
    case 'menu':
      return a ? `Choosing ${a.replace(/\s*>\s*/g, ' › ')}` : 'Choosing a menu item';
    case 'select':
      return `Selecting text${label ? ` in ${q(label, 30)}` : ''}`;
    case 'context':
      return `Opening the menu for ${target(a, label, 'an item')}`;
    case 'scroll': {
      const dir = words.find((w) => /^(up|down|left|right)$/i.test(w));
      return `Scrolling ${dir ? dir.toLowerCase() : ''}`.trim();
    }
    case 'drag':
      return 'Dragging an item';
    case 'find':
      return a ? `Looking for ${q(a, 40)}` : 'Looking around';
    case 'open_app':
      return a ? `Opening ${appNameFromBundleId(a)}` : 'Opening an app';
    case 'open_url':
      return a ? `Opening ${host(a)}` : 'Opening a link';
    case 'script':
      return a ? `Running ${a.replace(/[._]/g, ' ')}` : 'Running a script';
    case 'shortcut':
      return a ? `Running the shortcut ${q(a, 32)}` : 'Running a shortcut';
    case 'wait':
      return 'Waiting for the screen to settle';
    case 'ask':
      return a ? a : 'Asking you something';
    case 'done':
      return a ? a : 'Finished';
    case 'observe':
    case 'look':
      return 'Looking at the screen';
    default:
      return line.length > 60 ? `${line.slice(0, 59)}…` : line;
  }
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return `${m} min ${s} s`;
}
