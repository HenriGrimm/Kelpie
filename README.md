# Kelpie

Say what you want done on your Mac, and Kelpie does it, entirely on your machine.

Kelpie is a local, open-source voice desktop agent for Apple Silicon. You hold a hotkey and talk, or type. Kelpie reads the screen and does the task: it clicks, types and moves between apps. Speech recognition, the models and screen understanding all run locally: no account, no cloud, no usage caps.

> **Status:** pre-alpha, planning. Nothing to install yet. See [docs/PLAN.md](docs/PLAN.md).

## Targets

Kelpie ships a tuned model stack for each memory size:

| Mac memory | Profile |
|---|---|
| 24 GB | Compact |
| 32 GB | Standard |
| 64 GB | Pro |
| 128 GB | Max |

Requirements: Apple Silicon (M1 or later), macOS 14+.

## Docs

- [docs/PLAN.md](docs/PLAN.md): the product and architecture plan, per-tier model stacks and phases
- [docs/research/skydive.md](docs/research/skydive.md): notes on OpenAI Skydive, the system Kelpie is measured against
