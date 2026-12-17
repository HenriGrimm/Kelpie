/**
 * Running apps for the deny-list picker, from `lsappinfo` (no permission
 * needed), with icons from the bundle.
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { app } from 'electron';

import type { RunningApp } from '../shared/ipc.ts';
import { scoped } from './log.ts';

const run = promisify(execFile);
const log = scoped('apps');

interface Parsed {
  name: string;
  bundleId: string;
  path: string;
  type: string;
}

export function parseLsappinfo(text: string): Parsed[] {
  const out: Parsed[] = [];
  let cur: Partial<Parsed> | null = null;
  for (const line of text.split('\n')) {
    const head = /^\s*\d+\)\s+"(.*)"\s+ASN:/.exec(line);
    if (head) {
      if (cur?.bundleId) out.push(cur as Parsed);
      cur = { name: head[1]!, type: '', path: '', bundleId: '' };
      continue;
    }
    if (!cur) continue;
    const kv = /^\s+(bundleID|bundle path|type)\s*=\s*"?(.*?)"?\s*$/.exec(line);
    if (!kv) continue;
    if (kv[1] === 'bundleID') cur.bundleId = kv[2]!;
    else if (kv[1] === 'bundle path') cur.path = kv[2]!;
    else if (kv[1] === 'type') cur.type = kv[2]!;
  }
  if (cur?.bundleId) out.push(cur as Parsed);
  return out;
}

export async function runningApps(): Promise<RunningApp[]> {
  let stdout = '';
  try {
    ({ stdout } = await run('/usr/bin/lsappinfo', ['list'], { maxBuffer: 8 * 1024 * 1024, timeout: 4000 }));
  } catch (error) {
    log.warn('lsappinfo failed', error);
    return [];
  }
  const seen = new Set<string>();
  const parsed = parseLsappinfo(stdout).filter((a) => {
    if (a.type !== 'Foreground' || seen.has(a.bundleId)) return false;
    if (a.bundleId === 'com.kelpie.app' || a.bundleId.startsWith('com.github.Electron')) return false;
    seen.add(a.bundleId);
    return true;
  });
  const apps = await Promise.all(
    parsed.map(async (a): Promise<RunningApp> => {
      let icon: string | undefined;
      if (a.path) {
        try {
          icon = (await app.getFileIcon(a.path, { size: 'normal' })).toDataURL();
        } catch {
          /* no icon */
        }
      }
      return { bundleId: a.bundleId, name: a.name, ...(icon ? { icon } : {}) };
    }),
  );
  return apps.sort((x, y) => x.name.localeCompare(y.name));
}
