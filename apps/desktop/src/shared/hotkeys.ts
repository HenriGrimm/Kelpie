/**
 * Hotkey combos as Kelpie stores them ("ctrl+alt+space"), shared by the main
 * process (Electron accelerators) and the renderers (recorder, labels).
 *
 * The driver registers push-to-talk and stop with Carbon, which on macOS 15+
 * rejects combos whose only modifiers are Option and/or Shift, so validation
 * refuses those here too.
 */

export type Modifier = 'ctrl' | 'alt' | 'shift' | 'cmd';

export interface Combo {
  mods: Modifier[];
  key: string;
}

const MOD_ORDER: Modifier[] = ['ctrl', 'alt', 'shift', 'cmd'];
const MOD_ALIASES: Record<string, Modifier> = {
  ctrl: 'ctrl',
  control: 'ctrl',
  alt: 'alt',
  opt: 'alt',
  option: 'alt',
  shift: 'shift',
  cmd: 'cmd',
  command: 'cmd',
  meta: 'cmd',
  super: 'cmd',
};
const MOD_GLYPH: Record<Modifier, string> = { ctrl: '⌃', alt: '⌥', shift: '⇧', cmd: '⌘' };
const MOD_ACCEL: Record<Modifier, string> = { ctrl: 'Control', alt: 'Alt', shift: 'Shift', cmd: 'Command' };

const KEY_ALIASES: Record<string, string> = {
  enter: 'return',
  esc: 'escape',
  backspace: 'delete',
  del: 'forwarddelete',
  arrowup: 'up',
  arrowdown: 'down',
  arrowleft: 'left',
  arrowright: 'right',
  spacebar: 'space',
};

const KEY_GLYPH: Record<string, string> = {
  space: 'Space',
  return: '↩',
  escape: '⎋',
  delete: '⌫',
  forwarddelete: '⌦',
  tab: '⇥',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
  home: '↖',
  end: '↘',
  pageup: '⇞',
  pagedown: '⇟',
};

const KEY_ACCEL: Record<string, string> = {
  space: 'Space',
  return: 'Return',
  escape: 'Escape',
  delete: 'Backspace',
  forwarddelete: 'Delete',
  tab: 'Tab',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
};

/** Spoken names for VoiceOver ("Control Option Space"). */
const MOD_SPOKEN: Record<Modifier, string> = { ctrl: 'Control', alt: 'Option', shift: 'Shift', cmd: 'Command' };

export function parseCombo(text: string): Combo | null {
  const parts = text
    .toLowerCase()
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const mods = new Set<Modifier>();
  let key = '';
  for (const part of parts) {
    const mod = MOD_ALIASES[part];
    if (mod) mods.add(mod);
    else key = KEY_ALIASES[part] ?? part;
  }
  if (!key) return null;
  return { mods: MOD_ORDER.filter((m) => mods.has(m)), key };
}

export function serializeCombo(combo: Combo): string {
  return [...MOD_ORDER.filter((m) => combo.mods.includes(m)), combo.key].join('+');
}

/** "⌃⌥Space" */
export function formatCombo(text: string): string {
  const combo = parseCombo(text);
  if (!combo) return text;
  const key = KEY_GLYPH[combo.key] ?? (combo.key.length === 1 ? combo.key.toUpperCase() : capitalize(combo.key));
  return combo.mods.map((m) => MOD_GLYPH[m]).join('') + key;
}

/** "Control Option Space", for aria-labels. */
export function speakCombo(text: string): string {
  const combo = parseCombo(text);
  if (!combo) return text;
  const key = combo.key.length === 1 ? combo.key.toUpperCase() : capitalize(combo.key);
  return [...combo.mods.map((m) => MOD_SPOKEN[m]), key].join(' ');
}

/** Electron accelerator ("Control+Alt+Space"). */
export function toAccelerator(text: string): string | null {
  const combo = parseCombo(text);
  if (!combo) return null;
  const key = KEY_ACCEL[combo.key] ?? (combo.key.length === 1 ? combo.key.toUpperCase() : capitalize(combo.key));
  return [...combo.mods.map((m) => MOD_ACCEL[m]), key].join('+');
}

const RESERVED: Record<string, string> = {
  'cmd+space': 'Spotlight uses ⌘Space.',
  'ctrl+space': 'macOS uses ⌃Space to switch input sources.',
  'cmd+tab': 'macOS uses ⌘Tab to switch apps.',
  'cmd+q': '⌘Q quits the frontmost app.',
  'cmd+w': '⌘W closes windows.',
  'cmd+c': '⌘C is Copy.',
  'cmd+v': '⌘V is Paste.',
  'cmd+x': '⌘X is Cut.',
  'cmd+z': '⌘Z is Undo.',
  'cmd+a': '⌘A is Select All.',
  'cmd+shift+3': 'macOS uses this for screenshots.',
  'cmd+shift+4': 'macOS uses this for screenshots.',
  'cmd+shift+5': 'macOS uses this for screenshots.',
  'cmd+alt+escape': 'macOS uses this for Force Quit.',
};

/** null when usable, else a short reason. */
export function validateCombo(text: string): string | null {
  const combo = parseCombo(text);
  if (!combo) return 'Press a key together with ⌃ or ⌘.';
  if (combo.mods.length === 0) return 'Add ⌃ or ⌘ so the shortcut can’t fire while you type.';
  if (!combo.mods.includes('ctrl') && !combo.mods.includes('cmd')) {
    return 'macOS doesn’t allow Option- or Shift-only global shortcuts. Add ⌃ or ⌘.';
  }
  if (MOD_ALIASES[combo.key]) return 'Finish with a key that isn’t a modifier.';
  const reserved = RESERVED[serializeCombo(combo)];
  if (reserved) return reserved;
  return null;
}

/** Map KeyboardEvent.code (layout-independent) to a combo key name. */
export function keyFromCode(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-9]|20)$/.test(code)) return code.toLowerCase();
  const map: Record<string, string> = {
    Space: 'space',
    Enter: 'return',
    NumpadEnter: 'return',
    Escape: 'escape',
    Backspace: 'delete',
    Delete: 'forwarddelete',
    Tab: 'tab',
    ArrowUp: 'up',
    ArrowDown: 'down',
    ArrowLeft: 'left',
    ArrowRight: 'right',
    Home: 'home',
    End: 'end',
    PageUp: 'pageup',
    PageDown: 'pagedown',
    Minus: '-',
    Equal: '=',
    BracketLeft: '[',
    BracketRight: ']',
    Backslash: '\\',
    Semicolon: ';',
    Quote: "'",
    Comma: ',',
    Period: '.',
    Slash: '/',
    Backquote: '`',
  };
  return map[code] ?? null;
}

export function comboFromEvent(e: { code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }): string | null {
  const key = keyFromCode(e.code);
  if (!key) return null;
  const mods: Modifier[] = [];
  if (e.ctrlKey) mods.push('ctrl');
  if (e.altKey) mods.push('alt');
  if (e.shiftKey) mods.push('shift');
  if (e.metaKey) mods.push('cmd');
  return serializeCombo({ mods, key });
}

/** Live modifier glyphs while recording ("⌃⌥…"). */
export function modifierGlyphs(e: { ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }): string {
  return (e.ctrlKey ? '⌃' : '') + (e.altKey ? '⌥' : '') + (e.shiftKey ? '⇧' : '') + (e.metaKey ? '⌘' : '');
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
