/**
 * The two small YAML files Kelpie's self-update needs, written by
 * scripts/build-app.mjs:
 *
 * - `app-update.yml`, inside the app (Contents/Resources). electron-updater
 *   reads its cache folder name from it; the feed itself is set in code
 *   (apps/desktop/src/main/updater.ts).
 * - `latest-mac.yml`, next to the zip and uploaded with it to the GitHub
 *   release. electron-updater reads the version from it, downloads the zip it
 *   names and checks the download against its sha512.
 *
 * Kept in TypeScript (Node runs it directly) so the tests can check the
 * output with electron-updater's own parser.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const UPDATE_OWNER = 'HenriGrimm';
export const UPDATE_REPO = 'Kelpie';
/** ~/Library/Caches/<this>: where electron-updater keeps a downloaded update. */
export const UPDATER_CACHE_DIR = 'kelpie-updater';

/** Single-quoted YAML scalar. */
function q(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export function sha512Base64(file: string): string {
  return crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64');
}

export interface FeedEntry {
  version: string;
  /** The zip's file name as uploaded to the release (no folders, no spaces). */
  zipName: string;
  sha512: string;
  size: number;
  releaseDate: string;
}

export function latestMacYml(entry: FeedEntry): string {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(entry.version)) throw new Error(`not a release version: ${entry.version}`);
  if (entry.zipName !== path.basename(entry.zipName) || /\s/.test(entry.zipName) || !entry.zipName.endsWith('.zip')) throw new Error(`bad zip name: ${entry.zipName}`);
  if (!/^[A-Za-z0-9+/]{86}==$/.test(entry.sha512)) throw new Error('sha512 must be base64 (88 characters)');
  if (!Number.isInteger(entry.size) || entry.size <= 0) throw new Error(`bad size: ${entry.size}`);
  return [
    `version: ${q(entry.version)}`,
    'files:',
    `  - url: ${q(entry.zipName)}`,
    `    sha512: ${q(entry.sha512)}`,
    `    size: ${entry.size}`,
    `path: ${q(entry.zipName)}`,
    `sha512: ${q(entry.sha512)}`,
    `releaseDate: ${q(entry.releaseDate)}`,
    '',
  ].join('\n');
}

export function appUpdateYml(): string {
  return [`owner: ${q(UPDATE_OWNER)}`, `repo: ${q(UPDATE_REPO)}`, `provider: github`, `updaterCacheDirName: ${q(UPDATER_CACHE_DIR)}`, ''].join('\n');
}

/** Writes latest-mac.yml next to the zip and returns its path. */
export function writeLatestMacYml(zipPath: string, version: string, now = new Date()): string {
  const out = path.join(path.dirname(zipPath), 'latest-mac.yml');
  const yml = latestMacYml({ version, zipName: path.basename(zipPath), sha512: sha512Base64(zipPath), size: fs.statSync(zipPath).size, releaseDate: now.toISOString() });
  fs.writeFileSync(out, yml);
  return out;
}
