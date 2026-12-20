// Password manager autofill in browsers (agent/autofill.ts). macOS behaviour; Windows is in windows.test.ts.
process.env.KELPIE_PLATFORM ??= 'darwin';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DriverError, MockDriver, MOCK_SCRIPTS, type MockNode } from '@kelpie/driver-client';
import { DEFAULT_SETTINGS, type AppInfo, type ConfirmRequest, type CoreEvent, type Settings, type Snapshot } from '@kelpie/protocol';
import { TaskSession, type Pilot, type PilotCall } from '../src/agent/session.ts';
import { autofillCombo, fillState, isUnlockPrompt, pickManager } from '../src/agent/autofill.ts';
import { loadProfile } from '../src/models/profiles.ts';
import { classify, type SafetyContext } from '../src/safety/classify.ts';
import { actionGrammar, formatAction, parseAction, parseTurn } from '../src/dsl/actions.ts';
import { systemPrompt } from '../src/agent/prompt.ts';

function scriptedPilot(replies: string[]): Pilot & { calls: PilotCall[] } {
  const calls: PilotCall[] = [];
  return {
    vision: false,
    calls,
    async complete(call) {
      calls.push({ ...call, messages: structuredClone(call.messages) });
      const text = replies.shift() ?? 'fail "script exhausted"';
      call.onText?.(text, text);
      return { text, reasoning: '', finishReason: 'stop', timings: { promptTokens: 100, promptEvaluated: 20, promptMs: 1, predictedTokens: 10, predictedMs: 1, totalMs: 2, firstTokenMs: 1 } };
    },
  };
}

function harness(driver: MockDriver, pilot: Pilot | null, settings: Partial<Settings> = {}) {
  const events: CoreEvent[] = [];
  const confirms: ConfirmRequest[] = [];
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const deps = {
    driver, pilot, profile: loadProfile('compact'), settings: () => s, scripts: MOCK_SCRIPTS,
    emit: (e: CoreEvent) => events.push(e),
    confirm: async (req: ConfirmRequest) => { confirms.push(req); return true; },
    audit: () => undefined, memory: () => null, protectedPaths: ['Application Support/Kelpie'], log: () => undefined,
  };
  return { deps, events, confirms };
}

const CHROME: AppInfo = { pid: 60, bundleId: 'com.google.Chrome', name: 'Google Chrome', active: true, hidden: false };
const ONEPASSWORD: AppInfo = { pid: 70, bundleId: 'com.1password.1password', name: '1Password', active: false, hidden: false };

/** A sign-in page in Chrome; `fill` puts a login in when the manager's shortcut is pressed. */
function signInScene(opts: { fill?: boolean } = {}): MockDriver {
  const d = new MockDriver();
  const nodes: MockNode[] = [
    { id: 1, role: 'AXTextField', label: 'Email', value: '' },
    { id: 2, role: 'AXTextField', subrole: 'AXSecureTextField', label: 'Password', secure: true, value: '' },
    { id: 3, role: 'AXButton', label: 'Sign in' },
  ];
  d.addApp({
    info: { ...CHROME },
    window: { title: 'Sign in – Example' },
    focusedId: 2,
    nodes,
    onAutofill: (_manager, scene) => {
      if (opts.fill === false) return;
      const app = scene.apps.get('com.google.Chrome')!;
      app.nodes[0].value = 'dana@example.com';
      app.nodes[1].value = 'hunter2';
    },
    onPress: (node, scene) => {
      if (node.label === 'Sign in') scene.front!.window.title = 'Dashboard – Example';
    },
  });
  return d;
}

test('autofill signs in through the password manager; Kelpie never types or sees the password', async () => {
  const driver = signInScene();
  const pilot = scriptedPilot(['> Fill in the login\nautofill', '> Sign in\npress #3', 'done "Signed in to Example"']);
  const h = harness(driver, pilot);
  const outcome = await new TaskSession(h.deps, 'sign in to example.com').run();
  assert.equal(outcome.ok, true, outcome.summary);
  const call = driver.calls.find((c) => c.method === 'input.autofill');
  assert.deepEqual(call?.params, { manager: 'bitwarden' });
  assert.equal(driver.calls.filter((c) => c.method === 'input.type' || c.method === 'input.keys' || c.method === 'ax.setValue').length, 0);
  const after = pilot.calls[1].messages.at(-1)!.content as string;
  assert.match(after, /Bitwarden filled the sign-in form/);
  assert.match(after, /secure filled/);
  for (const c of pilot.calls) assert.doesNotMatch(JSON.stringify(c.messages), /hunter2/);
  assert.equal(h.confirms.length, 0);
});

test('autofill picks 1Password when its app is running', async () => {
  const driver = signInScene();
  driver.addApp({ info: { ...ONEPASSWORD }, window: { title: '1Password' }, nodes: [] });
  const pilot = scriptedPilot(['> Fill\nautofill', 'done "ok"']);
  await new TaskSession(harness(driver, pilot).deps, 'log me in').run();
  assert.deepEqual(driver.calls.find((c) => c.method === 'input.autofill')?.params, { manager: '1password' });
});

test('autofill waits while the user unlocks the password manager, then carries on', async () => {
  const driver = signInScene({ fill: false });
  driver.addApp({ info: { ...ONEPASSWORD }, window: { title: 'Unlock 1Password' }, nodes: [{ id: 50, role: 'AXTextField', subrole: 'AXSecureTextField', secure: true, label: 'Password' }] });
  const chrome = driver.apps.get('com.google.Chrome')!;
  chrome.onAutofill = (_m, scene) => {
    scene.activate('com.1password.1password');
    // The user unlocks; 1Password fills the page and the browser comes back to the front.
    setTimeout(() => {
      chrome.nodes[0].value = 'dana@example.com';
      chrome.nodes[1].value = 'hunter2';
      scene.activate('com.google.Chrome');
    }, 600);
  };
  const pilot = scriptedPilot(['> Fill\nautofill', '> Sign in\npress #3', 'done "ok"']);
  const h = harness(driver, pilot);
  const outcome = await new TaskSession(h.deps, 'sign in').run();
  assert.equal(outcome.ok, true, outcome.summary);
  assert.ok(h.events.some((e) => e.type === 'task.phase' && e.phase === 'paused' && /Waiting for you in 1Password/.test(e.detail ?? '')));
  assert.match(pilot.calls[1].messages.at(-1)!.content as string, /1Password filled the sign-in form/);
  // Nothing in 1Password's window was read or touched.
  assert.equal(driver.calls.filter((c) => c.method === 'ax.perform').length, 1);
});

test('when nothing is filled the pilot is told to ask the user, not for the password', async () => {
  const driver = signInScene({ fill: false });
  const pilot = scriptedPilot(['> Fill\nautofill', 'ask "Please sign in to Example, then say continue"']);
  const h = harness(driver, pilot);
  const session = new TaskSession(h.deps, 'sign in');
  const run = session.run();
  setTimeout(() => session.stop(), 300);
  await run;
  const after = pilot.calls[1].messages.at(-1)!.content as string;
  assert.match(after, /FAILED: Bitwarden filled nothing/);
  assert.match(after, /never ask for the password/);
});

test('autofill off in Settings presses nothing', async () => {
  const driver = signInScene();
  const pilot = scriptedPilot(['> Fill\nautofill', 'fail "no"']);
  await new TaskSession(harness(driver, pilot, { passwordManager: 'off' }).deps, 'sign in').run();
  assert.equal(driver.calls.filter((c) => c.method === 'input.autofill' || c.method === 'input.keys').length, 0);
  assert.match(pilot.calls[1].messages.at(-1)!.content as string, /autofill is off in Settings/);
});

test('a driver without input.autofill gets the shortcut as keys', async () => {
  const driver = signInScene();
  const call = driver.call.bind(driver);
  driver.call = (async (method: string, params: unknown) => {
    if (method === 'input.autofill') throw new DriverError('bad_request', "unknown method 'input.autofill'", method);
    return call(method as never, params as never);
  }) as typeof driver.call;
  const pilot = scriptedPilot(['> Fill\nautofill', 'done "ok"']);
  await new TaskSession(harness(driver, pilot).deps, 'sign in').run();
  assert.deepEqual(driver.calls.find((c) => c.method === 'input.keys')?.params, { combo: 'cmd+shift+l' });
});

function ctx(front: AppInfo, extra: Partial<SafetyContext> = {}): SafetyContext {
  return {
    request: 'sign in', snapshot: null, frontmost: front, lookup: () => undefined, autonomy: 'ask', denyApps: [], allowedUrlSchemes: [],
    scripts: [], sensitiveSources: new Set(), protectedPaths: [], ...extra,
  };
}

test('the classifier allows autofill only in a browser, and never in a password manager', () => {
  assert.equal(classify({ kind: 'autofill' }, ctx(CHROME)).risk, 'local');
  assert.equal(classify({ kind: 'autofill' }, ctx({ ...CHROME, bundleId: 'com.apple.Safari', name: 'Safari' })).risk, 'local');
  assert.equal(classify({ kind: 'autofill' }, ctx({ pid: 1, bundleId: 'com.apple.Terminal', name: 'Terminal', active: true, hidden: false })).risk, 'floor');
  assert.equal(classify({ kind: 'autofill' }, ctx({ ...ONEPASSWORD, active: true })).risk, 'floor');
  assert.equal(classify({ kind: 'autofill' }, ctx(CHROME, { denyApps: ['com.google.Chrome'] })).risk, 'floor');
});

test('manager choice, shortcuts and unlock prompts', () => {
  assert.equal(pickManager('auto', [CHROME]), 'bitwarden');
  assert.equal(pickManager(undefined, [CHROME, ONEPASSWORD]), '1password');
  assert.equal(pickManager('auto', [{ pid: 1, bundleId: 'C:\\Program Files\\1Password\\app\\8\\1Password.exe', name: '1Password', active: false, hidden: false }]), '1password');
  assert.equal(pickManager('bitwarden', [ONEPASSWORD]), 'bitwarden');
  assert.equal(pickManager('off', [ONEPASSWORD]), null);
  assert.equal(autofillCombo('1password', 'darwin'), 'cmd+\\');
  assert.equal(autofillCombo('bitwarden', 'win32'), 'ctrl+shift+l');
  assert.ok(isUnlockPrompt(ONEPASSWORD));
  assert.ok(isUnlockPrompt({ pid: 2, bundleId: 'com.apple.LocalAuthentication.UIAgent', name: 'Touch ID', active: true, hidden: false }));
  assert.ok(isUnlockPrompt({ pid: 3, bundleId: 'C:\\Windows\\System32\\CredentialUIBroker.exe', name: 'Windows Security', active: true, hidden: false }));
  assert.ok(!isUnlockPrompt(CHROME));
  assert.ok(!isUnlockPrompt(null));
});

test('fillState reads only whether fields hold text', () => {
  const snap = (nodes: Snapshot['nodes']): Snapshot => ({ snapshotId: 1, app: CHROME, window: { title: 'x', frame: [0, 0, 1, 1] }, focusedId: null, nodes, truncated: false, elapsedMs: 0 });
  const base = { parent: null, depth: 1, enabled: true, focused: false, actions: [], frame: [0, 0, 1, 1] as [number, number, number, number], fp: '' };
  const email = (value: string) => ({ ...base, id: 1, role: 'AXTextField', value });
  const pw = (filled?: boolean) => ({ ...base, id: 2, role: 'AXTextField', secure: true, filled });
  assert.equal(fillState(snap([email(''), pw(false)]), snap([email('a@b.c'), pw(true)])), 'filled');
  assert.equal(fillState(snap([email(''), pw(false)]), snap([email(''), pw(false)])), 'empty');
  // Windows and older drivers don't say whether a password field holds text: the username tells.
  assert.equal(fillState(snap([email(''), pw()]), snap([email('a@b.c'), pw()])), 'filled');
  assert.equal(fillState(snap([email(''), pw()]), snap([email(''), pw()])), 'unknown');
});

test('autofill in the action language, grammar and prompt', () => {
  assert.deepEqual(parseAction('autofill'), { kind: 'autofill' });
  assert.equal(formatAction({ kind: 'autofill' }), 'autofill');
  assert.throws(() => parseAction('autofill "x"'));
  assert.deepEqual(parseTurn('> Sign in\nautofill\npress #3').actions, [{ kind: 'autofill' }, { kind: 'press', id: 3 }]);
  assert.match(actionGrammar({ vision: false }), /\| autofill/);
  assert.match(actionGrammar({ vision: false }), /autofill ::= "autofill"/);
  const prompt = systemPrompt({ vision: false, scripts: [], os: 'darwin' });
  assert.match(prompt, /\nautofill: /);
  assert.match(prompt, /never ask for or type a password/);
});
