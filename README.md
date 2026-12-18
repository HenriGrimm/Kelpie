# Kelpie

Say what you want done on your Mac, and Kelpie does it, entirely on your machine.

Kelpie is a local, open-source voice desktop agent for Apple Silicon. You just talk to it ("Kelpie, open my calendar and add lunch with Sam tomorrow") and pause, or type. The name is yours to change. Kelpie reads the screen and does the task: it clicks, types and moves between apps. Speech recognition, the models and screen understanding all run locally: no account, no cloud, no usage caps.

> **Status:** v0.1, pre-release. Builds and runs from source on Apple Silicon. No signed, notarized download yet. See [docs/PLAN.md](docs/PLAN.md) and its implementation-status section.

## Targets

Kelpie ships a tuned model stack for each memory size:

| Mac memory | Profile |
|---|---|
| 24 GB | Compact |
| 32 GB | Standard |
| 64 GB | Pro |
| 128 GB | Max |

Requirements: Apple Silicon (M1 or later), macOS 14+.

## How it works

- **KelpieDriver** is a small signed Swift helper. It holds the Accessibility and Screen Recording grants, reads the front window's accessibility tree, and performs clicks and keystrokes. It has no network code.
- **kelpie-core** runs the agent loop. A local model (the *pilot*, served by llama.cpp) reads a compact text view of the window and replies in a small action language that a grammar constrains.
- **A deterministic safety classifier** checks every action before it reaches the driver. Sends, deletes, purchases and installs always wait for your approval. Password managers, the macOS password prompt and the Privacy & Security settings are never touched.
- **Voice** runs Parakeet speech recognition and Silero VAD locally, biased toward the names of your apps.
- **Kelpie.app** is the menu-bar app: always-on listening for its name (speech stays on the Mac), a HUD that shows each step, a confirm card, and an outline cursor that shows where Kelpie is acting.

## Build from source

Requirements: Apple Silicon, macOS 14+, Xcode 16+ (Swift 6), Node 24+.

```bash
npm install
```

```bash
npm run build:driver
```

```bash
npm test
```

Models: Kelpie uses GGUF weights already on disk (from Minnow, LM Studio or the Hugging Face cache) or downloads the tier's model on first use. It needs a recent `llama-server` (llama.cpp); set `KELPIE_LLAMA_DIR` to its folder if it isn't found.

```bash
npm run kelpie -- doctor
```

```bash
npm run kelpie -- run "open Safari and search for kelpie dogs"
```

During development the CLI can run the driver directly, without installing the login item. That driver then needs its own Accessibility grant (System Settings › Privacy & Security › Accessibility):

```bash
KELPIE_DRIVER_STDIO=native/driver-macos/build/KelpieDriver.app/Contents/MacOS/KelpieDriver npm run kelpie -- snapshot
```

Desktop app:

```bash
npm run build:app
```

## Command line and MCP

| Command | What it does |
|---|---|
| `kelpie run "…"` | Do a task; confirmations are asked on the terminal |
| `kelpie doctor` | Driver, permissions, tier, models, voice |
| `kelpie snapshot` | Print the front window as the pilot sees it |
| `kelpie bench` | Measure prefill and decode speed |
| `kelpie models [prepare]` | Show or download the tier's models |
| `kelpie memory [add … \| rm N]` | Facts Kelpie may use ("my manager is Dana") |
| `kelpie audit [YYYY-MM-DD]` | Read the encrypted action log |
| `kelpie mcp` | Serve `kelpie_do`, `kelpie_observe`, `kelpie_stop` over MCP (stdio) |
| `kelpie uninstall` | Remove the login item, grants and data |

## Eval

```bash
node eval/sim/run.ts --tier max --repeat 2
```

This runs the real pilot, prompt, loop and safety classifier against simulated apps, including traps (a "close this dialog" whose default button is Delete, and a prompt injection on a web page). Results go to `eval/results/<tier>/`.

## Docs

- [docs/PLAN.md](docs/PLAN.md): the product and architecture plan, per-tier model stacks and phases
- [docs/research/skydive.md](docs/research/skydive.md): notes on OpenAI Skydive, the system Kelpie is measured against

## License

Kelpie is licensed under the [Apache License 2.0](LICENSE). Anyone, including companies, can use, modify and redistribute it, commercially or not, as long as they keep the license and copyright notices.

The models Kelpie downloads have their own licenses. Every default in `profiles/` is Apache-2.0, MIT or CC-BY-4.0, and the app's About window lists them.
