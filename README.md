# Crankshaft

Continuous AI coding orchestrator — keeps Claude and Codex cranking out code while you sleep.

Crankshaft wraps the **Claude Code CLI** and **Codex CLI** (your existing accounts, no API keys needed) in a continuous loop with a multi-panel terminal UI for monitoring, reviewing, and directing work.

## Features

- **Continuous coding loop** — Agents pick up tasks, code, commit, and move to the next one automatically
- **Multi-panel TUI** — Live agent output, review queue, chat/instructions, task list, and usage status bar
- **Usage monitoring** — Parses Claude's JSONL logs for token usage over 5-hour rolling windows; auto-pauses at 80% (configurable)
- **Human review queue** — Agents flag decisions that need human input; approve/reject/defer from the TUI
- **Async instructions** — Drop instructions via CLI or the chat panel; agents pick them up automatically
- **Plug and play** — No API keys or credentials needed. Just have `claude` and/or `codex` CLI installed and logged in

## Install

```bash
npm install -g crankshaft
```

Or run from source:

```bash
git clone https://github.com/manojkur/crankshaft.git
cd crankshaft
npm install
npm run build
node dist/cli.js start
```

## Prerequisites

Run the setup wizard to check:

```bash
crankshaft setup
```

Required:
- **Node.js** >= 20
- **Git**

At least one of:
- **Claude Code CLI** (`npm i -g @anthropic-ai/claude-code`)
- **Codex CLI** (`npm i -g @openai/codex`)

Optional:
- **tmux** (for multi-agent isolation)
- **GitHub CLI** (`gh`) for PR creation

## Usage

### Start the TUI

```bash
# Start with defaults (1 agent, 80% usage limit)
crankshaft start

# Multiple agents, custom limit
crankshaft start --agents 3 --usage-limit 70

# Claude only
crankshaft start --claude-only --agents 2

# Specific project directory
crankshaft start --project /path/to/repo
```

### Send instructions

```bash
# From another terminal
crankshaft chat "Add unit tests for the auth module"
crankshaft chat "Fix the CSS layout bug on mobile" --priority high
```

### Check status

```bash
crankshaft status
crankshaft queue
```

## TUI Keyboard Shortcuts

| Key | Action |
|-----|--------|
| `1-4` | Switch panels (Agents / Review / Chat / Tasks) |
| `q` | Quit |
| `p` | Pause / Resume all agents |
| `r` | Run next queued task |
| `a` | Approve selected review item |
| `x` | Reject selected review item |
| `d` | Defer selected review item |
| `f` | Cycle task filter |

## Architecture

```
┌────────────────────────────────────────────────────────┐
│  CRANKSHAFT TUI                                        │
│  ┌─────────────────┬──────────────────┬───────────────┐│
│  │  Agent Panels   │  Review Queue    │  Activity Log ││
│  │  (live output   │  (pending human  │               ││
│  │   from claude/  │   approvals)     │               ││
│  │   codex)        │                  │               ││
│  ├─────────────────┴──────────────────┴───────────────┤│
│  │  Status: USAGE ████████░░░░ 47% │ 2 agents │ 12   ││
│  └────────────────────────────────────────────────────┘│
└────────────────────────────────────────────────────────┘
```

- **Orchestrator** spawns and manages agent processes (`claude -p` / `codex exec`)
- **Usage Monitor** parses `~/.claude/projects/*.jsonl` for token counts, enforces rolling window limits
- **SQLite DB** (`~/.crankshaft/crankshaft.db`) stores tasks, review items, instructions, usage logs
- **Ink (React for CLI)** renders the multi-panel TUI

## How it works

1. You add tasks via the Chat panel or `crankshaft chat` CLI
2. The orchestrator assigns tasks to idle agents
3. Agents run `claude -p "prompt" --output-format stream-json` or `codex exec "prompt" --json`
4. Output streams into the TUI in real-time
5. When an agent finishes, it auto-picks the next task
6. Usage is monitored every 30s — agents pause if usage hits the limit
7. Items needing human review appear in the Review Queue

## License

MIT
