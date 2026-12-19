// These tests check the macOS behaviour; they run the same on any OS (see windows.test.ts for Windows).
process.env.KELPIE_PLATFORM ??= 'darwin';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAction, parseTurn, formatAction, normalizeCombo, ParseError, type Action } from '../src/dsl/actions.ts';

const roundTrip: string[] = [
  'press #42',
  'set #17 "Q4 report"',
  'type "hello \\"world\\""',
  'key cmd+shift+4',
  'key tab x3',
  'menu "File > Export…"',
  'select #17 0..5',
  'context #42',
  'click "blue Export button"',
  'click 812,430',
  'rightclick 10,-20',
  'doubleclick 5,5',
  'scroll #9 down 3',
  'scroll up 2',
  'drag #3 -> #11',
  'find "Subject field"',
  'open_app "com.tinyspeck.slackmacgap"',
  'open_url "https://example.com/a?b=c"',
  'script "finder.rename_sequence" folder="~/Desktop" pattern="trip-{nn}"',
  'shortcut "Make GIF"',
  'wait 500',
  'look',
  'ask "Which Dana — Dana Ruiz or Dana Lee?"',
  'done "Sent the draft to Dana"',
  'fail "The file does not exist"',
];

test('every action round-trips through parse and format', () => {
  for (const line of roundTrip) assert.equal(formatAction(parseAction(line)), line, line);
});

test('combos normalize modifier order and aliases', () => {
  assert.equal(normalizeCombo('Shift+Cmd+4'), 'cmd+shift+4');
  assert.equal(normalizeCombo('option+enter'), 'alt+return');
  assert.equal(normalizeCombo('control+esc'), 'ctrl+escape');
  assert.throws(() => normalizeCombo('hyper+a'), ParseError);
  assert.throws(() => normalizeCombo('cmd+banana'), ParseError);
});

test('turns take a note, cap at four actions, and stop at a terminal', () => {
  const t = parseTurn('> Rename them\npress #1\npress #2\ndone "ok"\npress #3');
  assert.equal(t.note, 'Rename them');
  // a terminal after steps is dropped: it must be verified on its own turn
  assert.deepEqual(t.actions.map((a: Action) => a.kind), ['press', 'press']);
  assert.deepEqual(parseTurn('done "ok"').actions.map((a: Action) => a.kind), ['done']);
  const many = parseTurn('press #1\npress #2\npress #3\npress #4\npress #5');
  assert.equal(many.actions.length, 4);
});

test('lenient about fences and bullets, strict about actions', () => {
  const t = parseTurn('```\n- press #3\n2. key return\n```');
  assert.equal(t.actions.length, 2);
  assert.throws(() => parseTurn('press 3'), ParseError);
  assert.throws(() => parseTurn('teleport #3'), ParseError);
  assert.throws(() => parseTurn('> just a note'), ParseError);
  assert.throws(() => parseAction('type "unterminated'), ParseError);
  assert.throws(() => parseAction('select #1 5..2'), ParseError);
});

test('script params parse with escapes', () => {
  const a = parseAction('script "shortcuts.run" name="Say \\"hi\\"" input="a b"');
  assert.deepEqual(a, { kind: 'script', id: 'shortcuts.run', params: { name: 'Say "hi"', input: 'a b' } });
});

import { matchFastPath } from '../src/agent/fastpath.ts';
test('fast paths', () => {
  assert.equal(matchFastPath('open Safari')?.name, 'open_app');
  assert.equal(matchFastPath('Open com.apple.Safari')?.name, 'open_app');
  assert.equal(matchFastPath('go to github.com')?.actions[0].kind, 'open_url');
  assert.equal(matchFastPath('open safari and search for dogs'), null);
  assert.equal(matchFastPath('set volume to 30')?.name, 'volume');
  assert.equal(matchFastPath('turn on dark mode')?.actions[0].kind, 'script');
  assert.equal(matchFastPath('search for kelpie dogs')?.name, 'web_search');
  assert.equal(matchFastPath('email dana the report'), null);
});

test('an action written as the note runs first', async () => {
  const { parseTurn } = await import('../src/dsl/actions.ts');
  const t = parseTurn('> press #50\nset #60 "x"');
  assert.equal(t.note, null);
  assert.deepEqual(t.actions.map((a) => a.kind), ['press', 'set']);
  const f = parseTurn('> fail "no fields"\ndone "x"');
  assert.deepEqual(f.actions.map((a) => a.kind), ['fail']);
  assert.equal(parseTurn('> Opening a new email\npress #50').note, 'Opening a new email');
});

test('parseTurn skips prose around actions (endpoints run without the grammar)', () => {
  const t = parseTurn("> Opening Safari\nSure, I'll open Safari first.\nopen_app \"Safari\"\nThat should bring it to the front.");
  assert.equal(t.note, 'Opening Safari');
  assert.deepEqual(t.actions, [{ kind: 'open_app', app: 'Safari' }]);
  // An action on a second "> " line is kept; a second note line is not.
  const second = parseTurn('> Composing\n> press #4\n> then the body\nset #5 "hi"');
  assert.equal(second.note, 'Composing');
  assert.deepEqual(second.actions.map((a: Action) => a.kind), ['press', 'set']);
  // A line that starts with an action verb must still parse, in any case.
  assert.throws(() => parseTurn('> Opening\nI will press the button.\npress the OK button'), ParseError);
  assert.throws(() => parseTurn('Press #4\ntype "x"'), ParseError);
  assert.throws(() => parseTurn('Here is my plan.\nNothing to do yet.'), ParseError);
});
