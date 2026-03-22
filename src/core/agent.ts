import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import type { Database } from "sql.js";
import { saveDb } from "../db/index.js";

export type AgentType = "claude" | "codex";
export type AgentStatus = "idle" | "running" | "paused" | "error" | "stopped";

export interface AgentEvent {
  type: "output" | "status" | "error" | "commit" | "review_needed" | "complete";
  agentId: number;
  data: string;
  timestamp: Date;
}

export interface AgentConfig {
  type: AgentType;
  projectPath: string;
  sessionId?: string;
  maxTurns?: number;
  allowedTools?: string[];
}

export class Agent extends EventEmitter {
  readonly id: number;
  readonly type: AgentType;
  private process: ChildProcess | null = null;
  private status: AgentStatus = "idle";
  private outputBuffer: string[] = [];
  private projectPath: string;
  private sessionId?: string;
  private db: Database;

  constructor(id: number, config: AgentConfig, db: Database) {
    super();
    this.id = id;
    this.type = config.type;
    this.projectPath = config.projectPath;
    this.sessionId = config.sessionId;
    this.db = db;

    // Register in DB
    db.run(
      `INSERT OR REPLACE INTO agents (id, type, status, started_at) VALUES (?, ?, 'idle', datetime('now'))`,
      [id, config.type],
    );
    saveDb(db);
  }

  get currentStatus(): AgentStatus {
    return this.status;
  }

  get output(): string[] {
    return [...this.outputBuffer];
  }

  get latestOutput(): string {
    return this.outputBuffer.slice(-20).join("\n");
  }

  async start(prompt: string): Promise<void> {
    if (this.status === "running") return;

    this.setStatus("running");
    this.outputBuffer = [];

    const args = this.buildArgs(prompt);
    const cmd = this.type === "claude" ? "claude" : "codex";

    this.process = spawn(cmd, args, {
      cwd: this.projectPath,
      env: { ...process.env },
      stdio: ["pipe", "pipe", "pipe"],
    });

    this.process.stdout?.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      this.handleOutput(text);
    });

    this.process.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      this.handleOutput(text);
    });

    this.process.on("close", (code) => {
      if (this.status !== "stopped") {
        this.setStatus(code === 0 ? "idle" : "error");
        this.emitEvent("complete", `Process exited with code ${code}`);
      }
    });

    this.process.on("error", (err) => {
      this.setStatus("error");
      this.emitEvent("error", err.message);
    });

    this.updateDb({ current_task: prompt.slice(0, 200) });
  }

  private buildArgs(prompt: string): string[] {
    if (this.type === "claude") {
      const args = [
        "-p",
        prompt,
        "--output-format",
        "stream-json",
        "--max-turns",
        "50",
        "--allowedTools",
        "Bash(*)",
        "Edit(*)",
        "Write(*)",
        "Read(*)",
        "Glob(*)",
        "Grep(*)",
      ];
      if (this.sessionId) {
        args.push("--session-id", this.sessionId);
      }
      return args;
    }

    // Codex
    return ["exec", prompt, "--json", "--full-auto"];
  }

  private handleOutput(text: string) {
    const lines = text.split("\n").filter((l) => l.trim());
    for (const line of lines) {
      this.outputBuffer.push(line);
      // Keep buffer manageable
      if (this.outputBuffer.length > 500) {
        this.outputBuffer = this.outputBuffer.slice(-300);
      }

      // Try to parse JSON events
      try {
        const event = JSON.parse(line);
        this.handleJsonEvent(event);
      } catch {
        // Not JSON, just regular output
        this.emitEvent("output", line);
      }
    }
  }

  private handleJsonEvent(event: Record<string, unknown>) {
    // Claude stream-json events
    if (event.type === "result") {
      const result = event as Record<string, unknown>;
      if (result.session_id) {
        this.sessionId = result.session_id as string;
      }
      if (result.cost_usd !== undefined) {
        this.emitEvent(
          "output",
          `Cost: $${(result.cost_usd as number).toFixed(4)}`,
        );
      }
      if (result.num_turns !== undefined) {
        this.emitEvent(
          "output",
          `Turns: ${result.num_turns}`,
        );
      }
    }

    // Track token usage
    if (event.usage) {
      const usage = event.usage as Record<string, number>;
      const tokensIn = usage.input_tokens ?? 0;
      const tokensOut = usage.output_tokens ?? 0;
      this.db.run(
        `INSERT INTO usage_log (agent_id, tokens_in, tokens_out) VALUES (?, ?, ?)`,
        [this.id, tokensIn, tokensOut],
      );
      saveDb(this.db);
    }

    // Detect content that needs human review
    if (event.type === "assistant" && event.content) {
      const content = JSON.stringify(event.content);
      if (
        content.includes("need your input") ||
        content.includes("should I") ||
        content.includes("unclear") ||
        content.includes("ambiguous")
      ) {
        this.emitEvent("review_needed", content.slice(0, 500));
      }
    }
  }

  pause() {
    if (this.process && this.status === "running") {
      this.process.kill("SIGSTOP");
      this.setStatus("paused");
    }
  }

  resume() {
    if (this.process && this.status === "paused") {
      this.process.kill("SIGCONT");
      this.setStatus("running");
    }
  }

  stop() {
    if (this.process) {
      this.process.kill("SIGTERM");
      this.setStatus("stopped");
      this.process = null;
    }
  }

  private setStatus(status: AgentStatus) {
    this.status = status;
    this.updateDb({ status });
    this.emitEvent("status", status);
  }

  private updateDb(fields: Record<string, unknown>) {
    const sets = Object.entries(fields)
      .map(([k]) => `${k} = ?`)
      .join(", ");
    const values = Object.values(fields);
    this.db.run(
      `UPDATE agents SET ${sets}, updated_at = datetime('now') WHERE id = ?`,
      [...values, this.id],
    );
    saveDb(this.db);
  }

  private emitEvent(type: AgentEvent["type"], data: string) {
    const event: AgentEvent = {
      type,
      agentId: this.id,
      data,
      timestamp: new Date(),
    };
    this.emit("event", event);
  }
}
