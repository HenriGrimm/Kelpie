/**
 * Which OS Kelpie runs on, for code shared by the main process and the
 * renderers. Main reads `process.platform`; a sandboxed renderer has no
 * `process`, so it reads the preload's `window.kelpie.platform` instead.
 * Anything that isn't Windows keeps the macOS behaviour (tests run in Node).
 */

interface PlatformGlobals {
  kelpie?: { platform?: unknown };
  process?: { platform?: unknown };
}

export function currentPlatform(): string {
  const g = globalThis as unknown as PlatformGlobals;
  const fromBridge = g.kelpie?.platform;
  if (typeof fromBridge === 'string') return fromBridge;
  const fromProcess = g.process?.platform;
  return typeof fromProcess === 'string' ? fromProcess : 'darwin';
}

export function isWindows(): boolean {
  return currentPlatform() === 'win32';
}

/** "this Mac" / "this PC", for user-facing copy. */
export function thisComputer(): string {
  return isWindows() ? 'this PC' : 'this Mac';
}

/** "System Settings" / "Settings": the OS settings app, for user-facing copy. */
export function osSettingsName(): string {
  return isWindows() ? 'Windows Settings' : 'System Settings';
}
