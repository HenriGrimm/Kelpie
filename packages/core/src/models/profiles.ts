/**
 * Tier detection and per-tier profiles (PLAN §3.2, §3.3).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SystemInfo, TierId } from '@kelpie/protocol';

export interface ModelSpec {
  name: string;
  /** GGUF filename (first shard for split models). */
  file: string;
  /** Folder of `file` in the repo, when the repo keeps each quant in its own folder. */
  dir?: string;
  repo: string;
  mmproj?: { file: string; repo: string; alternates?: string[]; optional?: boolean };
  license: string;
  licenseNote?: string;
  quant: string;
  /** Download size (every shard). */
  approxBytes: number;
  /**
   * What the GPU keeps resident, when less than the download: Qwen4's
   * per-layer token tables (the second shard) stay memory-mapped on the CPU side.
   */
  residentBytes?: number;
  family: string;
}

export interface Profile {
  id: TierId;
  label: string;
  memGB: [number, number];
  budgetGB: number;
  pilot: {
    candidates: ModelSpec[];
    ctx: number;
    kvType: string;
    maxImageTokens: number;
    residency: 'pinned' | 'warm' | 'on-demand';
    idleUnloadMin: number | null;
  };
  grounder: 'pilot' | ModelSpec;
  thinker: 'pilot-thinking' | ModelSpec;
  observationTokens: number;
  diffTokens: number;
  speed: 'deliberate' | 'balanced' | 'fast';
  targets: { axStepSec: number; visionStepSec: number; coldFirstActionSec: number; evalPassRate: number };
}

/** What llama-server needs besides the weights: the mmproj, KV cache and compute buffers. */
export const MODEL_OVERHEAD_BYTES = 1.5e9;

/**
 * Whether a pilot candidate runs on a Mac with `memBytes` of RAM: resident
 * weights plus overhead within the ≈ 75% of RAM macOS lets the GPU wire by
 * default. The other 25% (4 GB on 16 GB, 16 GB on 64 GB) is left to macOS and
 * the user's apps, so the headroom scales with RAM.
 */
export function fitsMachine(spec: ModelSpec, memBytes: number): boolean {
  return (spec.residentBytes ?? spec.approxBytes) + MODEL_OVERHEAD_BYTES <= 0.75 * memBytes;
}

export const TIERS: TierId[] = ['compact', 'standard', 'pro', 'max'];

export function defaultProfilesDir(): string {
  const env = process.env.KELPIE_PROFILES_DIR;
  if (env) return env;
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../profiles');
}

export function loadProfile(tier: TierId, dir = defaultProfilesDir()): Profile {
  const file = path.join(dir, `${tier}.json`);
  const profile = JSON.parse(fs.readFileSync(file, 'utf8')) as Profile;
  if (profile.id !== tier) throw new Error(`${file} declares id ${profile.id}`);
  return profile;
}

export function loadLicenseAllowlist(dir = defaultProfilesDir()): string[] {
  return (JSON.parse(fs.readFileSync(path.join(dir, 'license-allowlist.json'), 'utf8')) as { allowed: string[] }).allowed;
}

export type TierDecision =
  | { tier: TierId; reason: string }
  | { tier: null; reason: string };

/**
 * RAM → tier per PLAN §3.2. 16 and 18 GB Macs run Compact (a 9B Q4 fits);
 * below 16 GB needs a LAN endpoint.
 * 48 GB is Standard+ (Standard with more context); it maps to Standard here and
 * the context bump is applied by `adjustForMachine`.
 */
export function detectTier(info: Pick<SystemInfo, 'memBytes' | 'chip'>): TierDecision {
  const gb = Math.round(info.memBytes / 2 ** 30);
  if (gb < 16) return { tier: null, reason: `${gb} GB is below the 16 GB Compact floor; use a LAN endpoint` };
  if (gb < 32) return { tier: 'compact', reason: `${gb} GB → Compact` };
  if (gb < 64) return { tier: 'standard', reason: `${gb} GB → Standard${gb >= 48 ? '+' : ''}` };
  if (gb < 96) return { tier: 'pro', reason: `${gb} GB → Pro` };
  return { tier: 'max', reason: `${gb} GB → Max` };
}

/** Machine-specific tweaks on top of the profile (Standard+ at 48 GB). */
export function adjustForMachine(profile: Profile, info: Pick<SystemInfo, 'memBytes'>): Profile {
  const gb = Math.round(info.memBytes / 2 ** 30);
  if (profile.id === 'standard' && gb >= 48) {
    return { ...profile, label: 'Standard+', pilot: { ...profile.pilot, ctx: 65536 } };
  }
  return profile;
}
