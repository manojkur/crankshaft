import { EventEmitter } from "node:events";
import { execSync } from "node:child_process";
import type { Database } from "sql.js";
import { Agent, type AgentType, type AgentEvent } from "./agent.js";
import { shouldPauseAgents, getUsageSnapshot, type UsageSnapshot } from "./usage.js";
import { saveDb } from "../db/index.js";
import { createWorktree, removeWorktree, mergeWorktree, isGitRepo, type WorktreeInfo } from "./worktree.js";
import { autoCommit, autoPush, recordCommit, hasUncommittedChanges } from "./git.js";
import { isTmuxAvailable } from "./tmux.js";
import { InstructionWatcher, type WatcherEvent } from "./watcher.js";

export interface OrchestratorConfig {
  projectPath: string;
  agentCount: number;
  usageLimit: number;
  claudeOnly: boolean;
  codexOnly: boolean;
  planType?: string;
  useWorktrees?: boolean;
  autoCommitEnabled?: boolean;
  autoPushEnabled?: boolean;
  useTmux?: boolean;
  watchInbox?: boolean;
}

export interface OrchestratorState {
  agents: Agent[];
  isPaused: boolean;
  totalCommits: number;
  usage: UsageSnapshot;
  currentCycle: number;
  worktrees: Map<number, WorktreeInfo>;
  tmuxAvailable: boolean;
  watcherActive: boolean;
  planType: string;
}

export class Orchestrator extends EventEmitter {
  private agents: Agent[] = [];
  private db: Database;
  private config: OrchestratorConfig;
  private isPaused = false;
  private usageCheckInterval: ReturnType<typeof setInterval> | null = null;
  private cycleCount = 0;
  private totalCommits = 0;
  private running = false;
  private worktrees = new Map<number, WorktreeInfo>();
  private watcher: InstructionWatcher | null = null;
  private isGit: boolean;

  constructor(config: OrchestratorConfig, db: Database) {
    super();
    this.config = {
      useWorktrees: true,
      autoCommitEnabled: true,
      autoPushEnabled: true,
      useTmux: false,
      watchInbox: true,
      planType: "pro",
      ...config,
    };
    this.db = db;
    this.isGit = isGitRepo(config.projectPath);
  }

  get state(): OrchestratorState {
    return {
      agents: this.agents,
      isPaused: this.isPaused,
      totalCommits: this.totalCommits,
      usage: getUsageSnapshot(this.db, this.config.planType),
      currentCycle: this.cycleCount,
      worktrees: this.worktrees,
      tmuxAvailable: isTmuxAvailable(),
      watcherActive: this.watcher !== null,
      planType: this.config.planType ?? "pro",
    };
  }

  async start() {
    if (this.running) return;
    this.running = true;

    // Determine agent types
    const types: AgentType[] = [];
    if (this.config.claudeOnly) {
      for (let i = 0; i < this.config.agentCount; i++) types.push("claude");
    } else if (this.config.codexOnly) {
      for (let i = 0; i < this.config.agentCount; i++) types.push("codex");
    } else {
      for (let i = 0; i < this.config.agentCount; i++) {
        types.push(i % 2 === 0 ? "claude" : "codex");
      }
    }

    // Create agents with worktrees if multi-agent and git repo
    const useWorktrees =
      this.config.useWorktrees &&
      this.isGit &&
      this.config.agentCount > 1;

    for (let i = 0; i < types.length; i++) {
      const agentId = i + 1;
      let agentPath = this.config.projectPath;

      // Create worktree for each agent (except first one uses main)
      if (useWorktrees && i > 0) {
        try {
          const wt = createWorktree(this.config.projectPath, agentId);
          this.worktrees.set(agentId, wt);
          agentPath = wt.path;
          this.emit(
            "log",
            `Created worktree for agent ${agentId}: ${wt.branch}`,
          );
        } catch (error) {
          this.emit(
            "log",
            `Failed to create worktree for agent ${agentId}, using main: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }

      const agent = new Agent(
        agentId,
        { type: types[i], projectPath: agentPath },
        this.db,
      );

      agent.on("event", (event: AgentEvent) => {
        this.handleAgentEvent(event);
      });

      this.agents.push(agent);
    }

    // Start usage monitoring
    this.usageCheckInterval = setInterval(() => {
      this.checkUsage();
    }, 30_000);

    // Start file watcher
    if (this.config.watchInbox) {
      this.watcher = new InstructionWatcher(this.db);
      this.watcher.on("event", (evt: WatcherEvent) => {
        this.emit("log", `[watcher] ${evt.message}`);
        if (evt.type === "instruction_added" && this.running && !this.isPaused) {
          // Auto-pick up new instructions
          setTimeout(() => this.runNextTask(), 1000);
        }
      });
      this.watcher.start();
      this.emit("log", `File watcher active: ${this.watcher.watchDir}`);
    }

    this.emit("started");
    this.emit("state", this.state);
  }

  async runTask(agentId: number, prompt: string) {
    const agent = this.agents.find((a) => a.id === agentId);
    if (!agent) return;

    if (this.isPaused) {
      this.emit(
        "log",
        `Agent ${agentId} task queued — orchestrator is paused for usage limits`,
      );
      return;
    }

    await agent.start(prompt);
  }

  async runNextTask() {
    // Find pending instructions
    const instructions = this.db.exec(
      `SELECT id, message, priority FROM instructions
       WHERE status = 'pending'
       ORDER BY
         CASE priority
           WHEN 'urgent' THEN 0
           WHEN 'high' THEN 1
           WHEN 'normal' THEN 2
           WHEN 'low' THEN 3
         END,
         created_at ASC
       LIMIT 1`,
    );

    if (instructions.length === 0 || instructions[0].values.length === 0) {
      // Find pending tasks
      const tasks = this.db.exec(
        `SELECT id, title, description FROM tasks
         WHERE status = 'pending'
         ORDER BY
           CASE priority
             WHEN 'urgent' THEN 0
             WHEN 'high' THEN 1
             WHEN 'normal' THEN 2
             WHEN 'low' THEN 3
           END,
           created_at ASC
         LIMIT 1`,
      );

      if (tasks.length === 0 || tasks[0].values.length === 0) return;

      const [taskId, title, description] = tasks[0].values[0];
      const prompt = description
        ? `${title}\n\n${description}`
        : String(title);

      const agent = this.agents.find((a) => a.currentStatus === "idle");
      if (!agent) return;

      this.db.run(
        `UPDATE tasks SET status = 'in_progress', assigned_agent_id = ? WHERE id = ?`,
        [agent.id, taskId],
      );
      saveDb(this.db);

      await this.runTask(agent.id, prompt);
      return;
    }

    // Process instruction
    const [instrId, message] = instructions[0].values[0];
    const agent = this.agents.find((a) => a.currentStatus === "idle");
    if (!agent) return;

    this.db.run(
      `UPDATE instructions SET status = 'acknowledged', acknowledged_at = datetime('now') WHERE id = ?`,
      [instrId],
    );
    saveDb(this.db);

    await this.runTask(agent.id, String(message));
  }

  private handleAgentEvent(event: AgentEvent) {
    this.emit("agentEvent", event);

    if (event.type === "review_needed") {
      this.db.run(
        `INSERT INTO review_queue (type, summary, details, agent_id) VALUES ('decision', ?, ?, ?)`,
        [
          `Agent ${event.agentId} needs human input`,
          event.data,
          event.agentId,
        ],
      );
      saveDb(this.db);
      this.emit("reviewNeeded", event);
    }

    if (event.type === "complete") {
      this.cycleCount++;

      // Auto-commit and push
      this.handlePostCompletion(event.agentId);

      this.emit("state", this.state);

      // Auto-pick next task if continuous mode
      if (this.running && !this.isPaused) {
        setTimeout(() => this.runNextTask(), 2000);
      }
    }
  }

  private handlePostCompletion(agentId: number) {
    const agent = this.agents.find((a) => a.id === agentId);
    if (!agent) return;

    // Determine the working directory for this agent
    const worktree = this.worktrees.get(agentId);
    const cwd = worktree?.path ?? this.config.projectPath;

    if (!this.isGit) return;

    // Auto-commit if there are changes
    if (this.config.autoCommitEnabled && hasUncommittedChanges(cwd)) {
      const commitResult = autoCommit(cwd, agentId);
      if (commitResult) {
        recordCommit(this.db, agentId, commitResult);
        this.totalCommits++;
        this.emit(
          "log",
          `Agent ${agentId} auto-committed: ${commitResult.message.split("\n")[0]} (${commitResult.filesChanged} files)`,
        );

        // Auto-push
        if (this.config.autoPushEnabled) {
          const pushResult = autoPush(cwd);
          if (pushResult.success) {
            this.emit(
              "log",
              `Agent ${agentId} pushed to ${pushResult.remote}/${pushResult.branch}`,
            );
          } else {
            this.emit(
              "log",
              `Agent ${agentId} push failed: ${pushResult.message}`,
            );
          }
        }
      }
    }

    // If using worktrees, try to merge back to main
    if (worktree) {
      const mergeResult = mergeWorktree(this.config.projectPath, worktree);
      if (mergeResult.success) {
        this.emit("log", `Agent ${agentId}: ${mergeResult.message}`);
      } else if (mergeResult.conflicted) {
        // Add to review queue for human resolution
        this.db.run(
          `INSERT INTO review_queue (type, summary, details, agent_id, branch_name)
           VALUES ('merge', ?, ?, ?, ?)`,
          [
            `Merge conflict: ${worktree.branch}`,
            mergeResult.message,
            agentId,
            worktree.branch,
          ],
        );
        saveDb(this.db);
        this.emit("log", `Agent ${agentId}: merge conflict, added to review queue`);
      } else {
        this.emit("log", `Agent ${agentId}: merge issue: ${mergeResult.message}`);
      }
    } else {
      // No worktree — check for new commits on main
      this.checkForNewCommits(agentId);
    }
  }

  private checkForNewCommits(agentId: number) {
    try {
      const latestHash = execSync("git rev-parse HEAD", {
        cwd: this.config.projectPath,
        encoding: "utf-8",
        stdio: "pipe",
      }).trim();

      const existing = this.db.exec(
        `SELECT id FROM commits WHERE commit_hash = ?`,
        [latestHash],
      );

      if (existing.length === 0 || existing[0].values.length === 0) {
        const message = execSync("git log -1 --pretty=%s", {
          cwd: this.config.projectPath,
          encoding: "utf-8",
          stdio: "pipe",
        }).trim();

        const branch = execSync("git rev-parse --abbrev-ref HEAD", {
          cwd: this.config.projectPath,
          encoding: "utf-8",
          stdio: "pipe",
        }).trim();

        this.db.run(
          `INSERT INTO commits (agent_id, commit_hash, branch, message, files_changed) VALUES (?, ?, ?, ?, 0)`,
          [agentId, latestHash, branch, message],
        );
        this.totalCommits++;
        saveDb(this.db);
      }
    } catch {
      // Not a git repo or no commits
    }
  }

  private checkUsage() {
    const shouldPause = shouldPauseAgents(
      this.db,
      this.config.usageLimit,
      this.config.planType,
    );

    if (shouldPause && !this.isPaused) {
      this.isPaused = true;
      for (const agent of this.agents) {
        agent.pause();
      }
      this.emit("paused", "Usage limit reached");
      this.emit(
        "log",
        `Paused all agents — usage at/above ${this.config.usageLimit}%`,
      );
    } else if (!shouldPause && this.isPaused) {
      this.isPaused = false;
      for (const agent of this.agents) {
        agent.resume();
      }
      this.emit("resumed", "Usage dropped below limit");
      this.emit("log", "Resumed agents — usage below limit");
    }

    this.emit("state", this.state);
  }

  pauseAll() {
    this.isPaused = true;
    for (const agent of this.agents) {
      agent.pause();
    }
    this.emit("paused", "Manual pause");
  }

  resumeAll() {
    this.isPaused = false;
    for (const agent of this.agents) {
      agent.resume();
    }
    this.emit("resumed", "Manual resume");
  }

  async stop() {
    this.running = false;

    if (this.usageCheckInterval) {
      clearInterval(this.usageCheckInterval);
    }

    // Stop file watcher
    if (this.watcher) {
      this.watcher.stop();
      this.watcher = null;
    }

    // Stop all agents
    for (const agent of this.agents) {
      agent.stop();
    }

    // Clean up worktrees
    for (const [agentId] of this.worktrees) {
      try {
        removeWorktree(this.config.projectPath, agentId);
        this.emit("log", `Cleaned up worktree for agent ${agentId}`);
      } catch {
        // Best effort cleanup
      }
    }
    this.worktrees.clear();

    this.emit("stopped");
  }
}
