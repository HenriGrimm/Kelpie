# AGENTS.md

Guidance for AI coding agents working in the Kelpie repo.

## What Kelpie is

A local, open-source, voice-driven desktop agent for Apple Silicon Macs. It is a standalone app that reuses code from [Minnow](../Minnow) (ported from Minnow commit `27dca8151`). The plan in [docs/PLAN.md](docs/PLAN.md) is the source of truth. Read it before making architectural changes, and update it when a decision changes.

## Non-negotiables

- **Local by default.** No telemetry, and no network calls except model downloads and endpoints the user configured.
- **Four tiers: 24 / 32 / 64 / 128 GB.** Every change that touches models, prompts or the agent loop must state its effect on the Compact (24 GB) tier. Prompt tokens and resident memory are budgets, not suggestions.
- **Safety is deterministic.** The action classifier runs after the model and before the driver, and must not depend on model output to decide.
- **The driver stays small.** KelpieDriver (Swift) holds Accessibility and Screen Recording grants. Keep it free of network code and third-party dependencies where possible.
- **Licenses:** the project license is not chosen yet (Apache-2.0 is proposed). Models shipped in profiles must be Apache-2.0, MIT or CC-BY-4.0. No non-commercial weights in defaults.

## Planned layout

See [docs/PLAN.md § 7](docs/PLAN.md). Nothing is scaffolded yet. Phase 0 (driver spike + per-tier eval) comes first.
