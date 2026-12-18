/**
 * Tier detection and per-tier profiles (PLAN §3.2, §3.3).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SystemInfo, TierId } from '@kelpie/protocol';
import { currentOS, type OS } from '../platform.ts';

export interface ModelSpec {
  name: string;
  /** GGUF filename (first shard for split models). */
  file: string;
  repo: string;
  mmproj?: { file: string; repo: string; alternates?: string[]; optional?: boolean };
  license: string;
  licenseNote?: string;
  quant: string;
  approxBytes: number;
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
 * RAM → tier per PLAN §3.2. 16/18 GB is unsupported in v1 (LAN endpoint only).
 * 48 GB is Standard+ (Standard with more context); it maps to Standard here and
 * the context bump is applied by `adjustForMachine`.
 */
export function detectTier(info: Pick<SystemInfo, 'memBytes' | 'chip' | 'gpus'>, os: OS = currentOS()): TierDecision {
  if (os === 'win32') return detectWindowsTier(info);
  const gb = Math.round(info.memBytes / 2 ** 30);
  if (gb < 24) return { tier: null, reason: `${gb} GB is below the 24 GB Compact floor; use a LAN endpoint` };
  if (gb < 32) return { tier: 'compact', reason: `${gb} GB → Compact` };
  if (gb < 64) return { tier: 'standard', reason: `${gb} GB → Standard${gb >= 48 ? '+' : ''}` };
  if (gb < 96) return { tier: 'pro', reason: `${gb} GB → Pro` };
  return { tier: 'max', reason: `${gb} GB → Max` };
}

/**
 * Windows: the model has to fit in the GPU's memory, so the tier follows VRAM first,
 * then RAM (docs/research/windows-port.md §3.3). Kelpie budgets VRAM − 1.5 GB for the
 * desktop and the HUD. Unified-memory PCs (graphics memory set aside from a large RAM)
 * follow the macOS tiers on that memory. No usable GPU → no tier (use a LAN endpoint,
 * or pick a profile in Settings).
 */
function detectWindowsTier(info: Pick<SystemInfo, 'memBytes' | 'gpus'>): TierDecision {
  const ram = Math.round(info.memBytes / 2 ** 30);
  const gpu = [...(info.gpus ?? [])].sort((a, b) => b.vramBytes - a.vramBytes)[0];
  const vram = gpu ? Math.round(gpu.vramBytes / 2 ** 30) : 0;
  const name = gpu?.name ?? 'no GPU';
  // NVIDIA (0x10de) makes no unified-memory PC GPUs; 40 GB+ set aside from RAM marks one (Strix Halo).
  if (gpu && gpu.vendorId !== 0x10de && vram >= 40 && ram >= 64 && vram >= ram * 0.4) {
    // Large graphics memory carved from RAM (Ryzen AI Max): the macOS tiers apply to it.
    if (vram >= 96) return { tier: 'max', reason: `${name}, ${vram} GB graphics memory → Max` };
    if (vram >= 48) return { tier: 'pro', reason: `${name}, ${vram} GB graphics memory → Pro` };
    return { tier: 'standard', reason: `${name}, ${vram} GB graphics memory → Standard` };
  }
  if (vram >= 32 && ram >= 64) return { tier: 'max', reason: `${name} ${vram} GB, ${ram} GB RAM → Max` };
  if (vram >= 20 && ram >= 32) return { tier: 'pro', reason: `${name} ${vram} GB, ${ram} GB RAM → Pro` };
  if (vram >= 12 && ram >= 32) return { tier: 'standard', reason: `${name} ${vram} GB, ${ram} GB RAM → Standard` };
  if (vram >= 8 && ram >= 16) return { tier: 'compact', reason: `${name} ${vram} GB, ${ram} GB RAM → Compact` };
  return { tier: null, reason: `${name}${vram ? ` ${vram} GB` : ''}, ${ram} GB RAM: below the 8 GB graphics / 16 GB RAM floor; use a LAN endpoint` };
}

/** Machine-specific tweaks on top of the profile (Standard+ at 48 GB). */
export function adjustForMachine(profile: Profile, info: Pick<SystemInfo, 'memBytes'>): Profile {
  const gb = Math.round(info.memBytes / 2 ** 30);
  if (profile.id === 'standard' && gb >= 48) {
    return { ...profile, label: 'Standard+', pilot: { ...profile.pilot, ctx: 65536 } };
  }
  return profile;
}
