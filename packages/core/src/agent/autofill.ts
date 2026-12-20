/**
 * Password manager autofill in browsers. Kelpie never sees, says or types a
 * password: the pilot's `autofill` presses the user's password manager's own
 * fill shortcut, the manager matches the page's site against its vault and
 * fills the form, and the pilot then presses the form's sign-in button.
 *
 * 1Password: ⌘\ (Ctrl+\ on Windows), its desktop app's Autofill / Fill in
 * Browser shortcut. Bitwarden: ⇧⌘L (Ctrl+Shift+L), its extension's "autofill
 * login". Either may first ask the user to unlock or to pick a login, in its
 * own window (which Kelpie never acts in) or the browser's extension popup.
 */

import type { AppInfo, AXNode, PasswordManager, Snapshot } from '@kelpie/protocol';
import type { OS } from '../platform.ts';
import { appKeys } from '../platform.ts';

export type Manager = '1password' | 'bitwarden';

export const MANAGER_NAMES: Record<Manager, string> = { '1password': '1Password', bitwarden: 'Bitwarden' };

const ONEPASSWORD_APP = /^(com\.1password\.|com\.agilebits\.)|^exe:1password\.exe$/i;

/** Which manager's shortcut to press, or null when autofill is off. */
export function pickManager(setting: PasswordManager | undefined, running: readonly AppInfo[]): Manager | null {
  const s = setting ?? 'auto';
  if (s === 'off') return null;
  if (s !== 'auto') return s;
  // 1Password's ⌘\ needs its desktop app; Bitwarden's shortcut lives in the browser extension alone.
  return running.some((a) => appKeys(a).some((k) => ONEPASSWORD_APP.test(k))) ? '1password' : 'bitwarden';
}

/** The manager's default browser fill shortcut, in Kelpie's combo syntax. */
export function autofillCombo(manager: Manager, os: OS): string {
  const mod = os === 'win32' ? 'ctrl' : 'cmd';
  return manager === '1password' ? `${mod}+\\` : `${mod}+shift+l`;
}

const PROMPT_BUNDLES = new Set([
  'com.apple.SecurityAgent',
  'com.apple.LocalAuthentication.UIAgent',
  'com.apple.CoreAuthentication.agent',
  'com.apple.coreservices.uiagent',
]);
const PROMPT_APP = /^(com\.1password\.|com\.agilebits\.|com\.bitwarden\.|com\.dashlane\.|com\.lastpass\.|org\.keepassxc\.)|^exe:(1password|bitwarden|keepassxc|dashlane|lastpass|credentialuibroker|consent)\.exe$/i;

/**
 * The app in front is the password manager or a system authentication prompt
 * (Touch ID, Windows Hello): the user has to unlock or pick a login there.
 */
export function isUnlockPrompt(app: AppInfo | null): boolean {
  if (!app) return false;
  if (PROMPT_BUNDLES.has(app.bundleId)) return true;
  return appKeys(app).some((k) => PROMPT_APP.test(k));
}

export type FillState = 'filled' | 'empty' | 'unknown';

/**
 * Whether the page's password field holds text now. Drivers that report
 * `filled` on secure fields (macOS 0.1.7+) give a definite answer; otherwise a
 * username field that gained text counts as filled.
 */
export function fillState(before: Snapshot | null, after: Snapshot): FillState {
  const secure = after.nodes.filter((n) => n.secure);
  if (secure.some((n) => n.filled === true)) return 'filled';
  const prior = new Map<number, AXNode>((before?.nodes ?? []).map((n) => [n.id, n]));
  const gained = after.nodes.some((n) => !n.secure && /^(AXTextField|AXComboBox)$/.test(n.role) && n.value && n.value !== prior.get(n.id)?.value);
  if (gained && before) return 'filled';
  if (secure.length && secure.every((n) => n.filled === false)) return 'empty';
  return 'unknown';
}
