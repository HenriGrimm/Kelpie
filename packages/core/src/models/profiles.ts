/**
 * Tier detection and per-tier profiles (PLAN §3.2, §3.3).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GpuInfo, SystemInfo, TierId } from '@kelpie/protocol';
import { currentOS, type OS } from '../platform.ts';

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
 * the user's apps, so the headroom scales with RAM. On a Windows PC: graphics
 * memory plus spare RAM (see `fitsPC`).
 */
export function fitsMachine(spec: ModelSpec, memBytes: number, gpus?: GpuInfo[], os: OS = currentOS()): boolean {
  const need = (spec.residentBytes ?? spec.approxBytes) + MODEL_OVERHEAD_BYTES;
  if (os === 'win32') return fitsPC(spec, need, memBytes, gpus);
  return need <= 0.75 * memBytes;
}

const GB = 1e9;
/** Below this, Windows and its apps leave no RAM to spare for expert layers. */
const PC_MIN_RAM_FOR_OFFLOAD = 23e9;
/** A GPU smaller than this can't hold Qwen4's shared weights, KV cache and buffers. */
const PC_MIN_VRAM_FOR_OFFLOAD = 6e9;

/** The PC's largest graphics adapter, if any. */
function mainGpu(gpus?: GpuInfo[]): GpuInfo | undefined {
  return [...(gpus ?? [])].sort((a, b) => b.vramBytes - a.vramBytes)[0];
}

/**
 * What a Windows PC can give the model: graphics memory less 1.5 GB for the desktop,
 * plus the share of RAM that llama.cpp may fill with expert layers. It runs with
 * `--fit`, which keeps the shared weights and as many experts as fit on the GPU and
 * the rest in RAM. RAM keeps 40% for Windows and other apps, and 3 GB for speech and
 * the app.
 */
export function pcModelBudgetBytes(memBytes: number, gpus?: GpuInfo[]): number {
  const vram = Math.max(0, (mainGpu(gpus)?.vramBytes ?? 0) - 1.5 * GB);
  return vram + Math.max(0, memBytes * 0.6 - 3 * GB);
}

/**
 * Windows: a model fits when graphics memory plus spare RAM holds it. A Qwen4 quant
 * larger than the GPU's share also needs a 6 GB GPU and 24 GB of RAM, so that the
 * experts kept in RAM don't starve Windows.
 */
function fitsPC(spec: ModelSpec, need: number, memBytes: number, gpus?: GpuInfo[]): boolean {
  if (need > pcModelBudgetBytes(memBytes, gpus)) return false;
  // A dense model (no residentBytes) may spill a few layers to RAM on any PC.
  if (spec.residentBytes === undefined) return true;
  const vram = mainGpu(gpus)?.vramBytes ?? 0;
  if (need <= vram - 1.5 * GB) return true;
  return vram >= PC_MIN_VRAM_FOR_OFFLOAD && memBytes >= PC_MIN_RAM_FOR_OFFLOAD;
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
export function detectTier(info: Pick<SystemInfo, 'memBytes' | 'chip' | 'gpus'>, os: OS = currentOS()): TierDecision {
  if (os === 'win32') return detectWindowsTier(info);
  const gb = Math.round(info.memBytes / 2 ** 30);
  if (gb < 16) return { tier: null, reason: `${gb} GB is below the 16 GB Compact floor; use a LAN endpoint` };
  if (gb < 32) return { tier: 'compact', reason: `${gb} GB → Compact` };
  if (gb < 64) return { tier: 'standard', reason: `${gb} GB → Standard${gb >= 48 ? '+' : ''}` };
  if (gb < 96) return { tier: 'pro', reason: `${gb} GB → Pro` };
  return { tier: 'max', reason: `${gb} GB → Max` };
}

/** Qwen4's smallest quant in the profiles (UD-IQ3_XXS): if this fits, Qwen4 runs. */
const QWEN4_MIN_RESIDENT = 17.21e9;

/**
 * Windows: the tier follows graphics memory first, then RAM
 * (docs/research/windows-port.md §3.3). Every tier lists the same Qwen4 ladder, and
 * `fitsMachine` picks the largest quant that graphics memory plus spare RAM holds;
 * the tier sets context and observation size. Unified-memory PCs (graphics memory set
 * aside from a large RAM) follow the macOS tiers on that memory. No usable GPU and no
 * room for Qwen4 → no tier (use a LAN endpoint, or pick a profile in Settings).
 */
function detectWindowsTier(info: Pick<SystemInfo, 'memBytes' | 'gpus'>): TierDecision {
  const ram = Math.round(info.memBytes / 2 ** 30);
  const gpu = mainGpu(info.gpus);
  const vram = gpu ? Math.round(gpu.vramBytes / 2 ** 30) : 0;
  const name = gpu?.name ?? 'no GPU';
  // NVIDIA (0x10de) makes no unified-memory PC GPUs; 40 GB+ set aside from RAM marks one (Strix Halo).
  if (gpu && gpu.vendorId !== 0x10de && vram >= 40 && ram >= 64 && vram >= ram * 0.4) {
    if (vram >= 96) return { tier: 'max', reason: `${name}, ${vram} GB graphics memory → Max` };
    if (vram >= 48) return { tier: 'pro', reason: `${name}, ${vram} GB graphics memory → Pro` };
    return { tier: 'standard', reason: `${name}, ${vram} GB graphics memory → Standard` };
  }
  if (vram >= 32 && ram >= 64) return { tier: 'max', reason: `${name} ${vram} GB, ${ram} GB RAM → Max` };
  const qwen4 = fitsPC({ residentBytes: QWEN4_MIN_RESIDENT } as ModelSpec, QWEN4_MIN_RESIDENT + MODEL_OVERHEAD_BYTES, info.memBytes, info.gpus);
  if (qwen4) {
    const tier: TierId = vram >= 16 && ram >= 32 ? 'pro' : 'standard';
    return { tier, reason: `${name} ${vram} GB, ${ram} GB RAM → ${tier === 'pro' ? 'Pro' : 'Standard'} (Qwen4, experts in RAM as needed)` };
  }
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
