/**
 * Resolves app names the pilot or user says ("Mail", "VS Code", "slack") to
 * bundle ids: running apps first, then an index of installed apps built from
 * Info.plists, then Spotlight.
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AppInfo } from '@kelpie/protocol';

const run = promisify(execFile);

const ALIASES: Record<string, string> = {
  'vs code': 'com.microsoft.VSCode',
  vscode: 'com.microsoft.VSCode',
  code: 'com.microsoft.VSCode',
  chrome: 'com.google.Chrome',
  'google chrome': 'com.google.Chrome',
  arc: 'company.thebrowser.Browser',
  settings: 'com.apple.systempreferences',
  'system settings': 'com.apple.systempreferences',
  'system preferences': 'com.apple.systempreferences',
  messages: 'com.apple.MobileSMS',
  imessage: 'com.apple.MobileSMS',
  calendar: 'com.apple.iCal',
  ical: 'com.apple.iCal',
  contacts: 'com.apple.AddressBook',
  terminal: 'com.apple.Terminal',
  iterm: 'com.googlecode.iterm2',
  finder: 'com.apple.finder',
  safari: 'com.apple.Safari',
  mail: 'com.apple.mail',
  notes: 'com.apple.Notes',
  reminders: 'com.apple.reminders',
  music: 'com.apple.Music',
  photos: 'com.apple.Photos',
  preview: 'com.apple.Preview',
  textedit: 'com.apple.TextEdit',
  slack: 'com.tinyspeck.slackmacgap',
  'app store': 'com.apple.AppStore',
  calculator: 'com.apple.calculator',
  maps: 'com.apple.Maps',
  facetime: 'com.apple.FaceTime',
  word: 'com.microsoft.Word',
  excel: 'com.microsoft.Excel',
  powerpoint: 'com.microsoft.Powerpoint',
  outlook: 'com.microsoft.Outlook',
  zoom: 'us.zoom.xos',
  spotify: 'com.spotify.client',
  xcode: 'com.apple.dt.Xcode',
  shortcuts: 'com.apple.shortcuts',
  pages: 'com.apple.iWork.Pages',
  numbers: 'com.apple.iWork.Numbers',
  keynote: 'com.apple.iWork.Keynote',
};

const APP_DIRS = ['/Applications', '/System/Applications', '/System/Applications/Utilities', '/Applications/Utilities', path.join(os.homedir(), 'Applications'), '/System/Library/CoreServices'];

let index: Map<string, string> | null = null;

function normalize(name: string): string {
  return name.toLowerCase().replace(/\.app$/, '').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

/** name → bundle id for installed apps, read from Info.plist (CFBundleIdentifier) with plutil-free XML/binary fallback via `defaults`. */
async function buildIndex(): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const bundles: string[] = [];
  for (const dir of APP_DIRS) {
    let entries: string[] = [];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const e of entries) if (e.endsWith('.app')) bundles.push(path.join(dir, e));
  }
  await Promise.all(
    bundles.map(async (bundle) => {
      try {
        const { stdout } = await run('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', path.join(bundle, 'Contents/Info.plist')], { timeout: 3000 });
        const id = stdout.trim();
        if (id) map.set(normalize(path.basename(bundle)), id);
      } catch {
        // unreadable bundle
      }
    }),
  );
  return map;
}

export async function warmAppIndex(): Promise<void> {
  index ??= await buildIndex();
}

const looksLikeBundleId = (s: string) => /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+){2,}$/.test(s);

export async function resolveApp(name: string, running: AppInfo[]): Promise<{ bundleId: string; name: string } | null> {
  const raw = name.trim();
  if (looksLikeBundleId(raw)) return { bundleId: raw, name: running.find((a) => a.bundleId === raw)?.name ?? raw };
  const n = normalize(raw);
  const hit = running.find((a) => normalize(a.name) === n);
  if (hit) return { bundleId: hit.bundleId, name: hit.name };
  if (ALIASES[n]) return { bundleId: ALIASES[n], name: raw };
  await warmAppIndex();
  const exact = index!.get(n);
  if (exact) return { bundleId: exact, name: raw };
  for (const [appName, id] of index!) if (appName.startsWith(n) || n.startsWith(appName)) return { bundleId: id, name: appName };
  const partial = running.find((a) => normalize(a.name).includes(n));
  if (partial) return { bundleId: partial.bundleId, name: partial.name };
  try {
    const { stdout } = await run('/usr/bin/mdfind', [`kMDItemContentType == "com.apple.application-bundle" && kMDItemDisplayName == "${raw.replace(/["\\*]/g, '')}*"cd`], { timeout: 3000 });
    const first = stdout.split('\n').find(Boolean);
    if (first) {
      const { stdout: id } = await run('/usr/bin/mdls', ['-raw', '-name', 'kMDItemCFBundleIdentifier', first], { timeout: 3000 });
      if (id && id !== '(null)') return { bundleId: id.trim(), name: path.basename(first, '.app') };
    }
  } catch {
    // Spotlight unavailable
  }
  return null;
}
