import { execSync, spawn, type ChildProcess } from "node:child_process";

/**
 * tmux integration for persistent agent sessions.
 * Agents run inside tmux sessions so they survive terminal disconnects.
 */

const SESSION_PREFIX = "crankshaft-";

/**
 * Check if tmux is available.
 */
export function isTmuxAvailable(): boolean {
  try {
    execSync("which tmux", { encoding: "utf-8", stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

/**
 * Check if we're currently inside a tmux session.
 */
export function isInsideTmux(): boolean {
  return !!process.env.TMUX;
}

/**
 * Get the session name for an agent.
 */
function sessionName(agentId: number): string {
  return `${SESSION_PREFIX}agent-${agentId}`;
}

/**
 * Create a tmux session for an agent and run a command in it.
 * Returns immediately — the command runs inside tmux.
 */
export function createTmuxSession(
  agentId: number,
  command: string,
  cwd: string,
): boolean {
  const name = sessionName(agentId);

  // Kill existing session if any
  killTmuxSession(agentId);

  try {
    execSync(
      `tmux new-session -d -s "${name}" -c "${cwd}" "${command}"`,
      { encoding: "utf-8", stdio: "pipe" },
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Send a command to a running tmux session.
 */
export function sendToTmuxSession(
  agentId: number,
  command: string,
): boolean {
  const name = sessionName(agentId);
  try {
    execSync(
      `tmux send-keys -t "${name}" "${command.replace(/"/g, '\\"')}" Enter`,
      { encoding: "utf-8", stdio: "pipe" },
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Capture the current output of a tmux session.
 */
export function captureTmuxOutput(
  agentId: number,
  lines: number = 50,
): string | null {
  const name = sessionName(agentId);
  try {
    const output = execSync(
      `tmux capture-pane -t "${name}" -p -S -${lines}`,
      { encoding: "utf-8", stdio: "pipe" },
    );
    return output;
  } catch {
    return null;
  }
}

/**
 * Check if a tmux session exists and is alive.
 */
export function isTmuxSessionAlive(agentId: number): boolean {
  const name = sessionName(agentId);
  try {
    execSync(`tmux has-session -t "${name}" 2>/dev/null`, {
      encoding: "utf-8",
      stdio: "pipe",
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Kill a tmux session.
 */
export function killTmuxSession(agentId: number): boolean {
  const name = sessionName(agentId);
  try {
    execSync(`tmux kill-session -t "${name}" 2>/dev/null`, {
      encoding: "utf-8",
      stdio: "pipe",
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * List all crankshaft tmux sessions.
 */
export function listTmuxSessions(): Array<{
  name: string;
  agentId: number;
  attached: boolean;
  created: string;
}> {
  try {
    const output = execSync(
      `tmux list-sessions -F "#{session_name}|#{session_attached}|#{session_created}" 2>/dev/null`,
      { encoding: "utf-8", stdio: "pipe" },
    ).trim();

    if (!output) return [];

    return output
      .split("\n")
      .filter((line) => line.startsWith(SESSION_PREFIX))
      .map((line) => {
        const [name, attached, created] = line.split("|");
        const agentIdStr = name.replace(`${SESSION_PREFIX}agent-`, "");
        return {
          name,
          agentId: parseInt(agentIdStr, 10),
          attached: attached === "1",
          created: new Date(parseInt(created, 10) * 1000).toISOString(),
        };
      });
  } catch {
    return [];
  }
}

/**
 * Build the full command string for running an agent in tmux.
 */
export function buildAgentCommand(
  agentType: "claude" | "codex",
  prompt: string,
  options: {
    sessionId?: string;
    maxTurns?: number;
  } = {},
): string {
  const escapedPrompt = prompt.replace(/'/g, "'\\''");

  if (agentType === "claude") {
    let cmd = `claude -p '${escapedPrompt}' --output-format stream-json --max-turns ${options.maxTurns ?? 50}`;
    cmd += ` --allowedTools 'Bash(*)' 'Edit(*)' 'Write(*)' 'Read(*)' 'Glob(*)' 'Grep(*)'`;
    if (options.sessionId) {
      cmd += ` --session-id '${options.sessionId}'`;
    }
    return cmd;
  }

  // Codex
  return `codex exec '${escapedPrompt}' --json --full-auto`;
}

/**
 * Spawn an agent in tmux with full persistence.
 * If tmux is not available, falls back to a regular child process.
 */
export function spawnAgentProcess(
  agentId: number,
  agentType: "claude" | "codex",
  prompt: string,
  cwd: string,
  options: {
    useTmux?: boolean;
    sessionId?: string;
    maxTurns?: number;
  } = {},
): { tmux: boolean; process?: ChildProcess } {
  const command = buildAgentCommand(agentType, prompt, options);

  if (options.useTmux && isTmuxAvailable()) {
    const success = createTmuxSession(agentId, command, cwd);
    if (success) {
      return { tmux: true };
    }
  }

  // Fallback: spawn as child process
  const args = command.split(" ");
  const cmd = args.shift()!;
  const proc = spawn(cmd, args, {
    cwd,
    env: { ...process.env },
    stdio: ["pipe", "pipe", "pipe"],
    shell: true,
  });

  return { tmux: false, process: proc };
}

/**
 * Kill all crankshaft tmux sessions.
 */
export function killAllTmuxSessions(): number {
  const sessions = listTmuxSessions();
  let killed = 0;
  for (const session of sessions) {
    if (killTmuxSession(session.agentId)) {
      killed++;
    }
  }
  return killed;
}
