#!/usr/bin/env node
import { Command } from "commander";
import { render } from "ink";
import React from "react";
import { App } from "./components/App.js";
import { setup } from "./core/setup.js";
import { getDb } from "./db/index.js";
import { saveDb } from "./db/index.js";

const program = new Command();

program
  .name("crankshaft")
  .description(
    "Continuous AI coding orchestrator — keeps Claude and Codex cranking out code",
  )
  .version("0.1.0");

program
  .command("start")
  .description("Start the Crankshaft TUI and begin orchestration")
  .option("-p, --project <path>", "Project directory to work in", process.cwd())
  .option(
    "-a, --agents <number>",
    "Number of concurrent agents to run",
    "1",
  )
  .option(
    "--usage-limit <percent>",
    "Pause agents when usage exceeds this percentage",
    "80",
  )
  .option(
    "--plan <type>",
    "Anthropic plan type: pro, max_5x, max_20x",
    "pro",
  )
  .option("--claude-only", "Only use Claude Code CLI")
  .option("--codex-only", "Only use Codex CLI")
  .option("--no-worktrees", "Disable git worktree isolation for agents")
  .option("--no-auto-commit", "Disable auto-commit after task completion")
  .option("--no-auto-push", "Disable auto-push after commits")
  .option("--tmux", "Run agents in tmux sessions for persistence")
  .option("--no-watch", "Disable file watcher for ~/.crankshaft/inbox/")
  .action(async (opts) => {
    const db = await getDb();
    const { unmount } = render(
      <App
        projectPath={opts.project}
        agentCount={parseInt(opts.agents, 10)}
        usageLimit={parseInt(opts.usageLimit, 10)}
        planType={opts.plan}
        claudeOnly={opts.claudeOnly ?? false}
        codexOnly={opts.codexOnly ?? false}
        useWorktrees={opts.worktrees ?? true}
        autoCommitEnabled={opts.autoCommit ?? true}
        autoPushEnabled={opts.autoPush ?? true}
        useTmux={opts.tmux ?? false}
        watchInbox={opts.watch ?? true}
        db={db}
      />,
    );

    process.on("SIGINT", () => {
      unmount();
      process.exit(0);
    });
  });

program
  .command("setup")
  .description("Check prerequisites and configure Crankshaft")
  .action(async () => {
    await setup();
  });

program
  .command("chat")
  .description("Send an instruction to running agents")
  .argument("<message>", "Instruction message")
  .option(
    "--priority <level>",
    "Priority: low, normal, high, urgent",
    "normal",
  )
  .action(async (message, opts) => {
    const db = await getDb();
    db.run(
      `INSERT INTO instructions (message, priority, status) VALUES (?, ?, 'pending')`,
      [message, opts.priority],
    );
    saveDb(db);
    console.log(`Instruction queued: "${message}" [${opts.priority}]`);
  });

program
  .command("queue")
  .description("View the review queue")
  .action(async () => {
    const db = await getDb();
    const items = db.exec(
      `SELECT id, type, summary, status, created_at FROM review_queue WHERE status = 'pending' ORDER BY created_at DESC`,
    );
    if (items.length === 0 || items[0].values.length === 0) {
      console.log("Review queue is empty.");
      return;
    }
    console.log("\nPending Review Items:");
    console.log("─".repeat(60));
    for (const row of items[0].values) {
      console.log(`  [${row[0]}] ${row[1]}: ${row[2]} (${row[4]})`);
    }
  });

program
  .command("status")
  .description("Show current agent status and usage")
  .action(async () => {
    const db = await getDb();
    const agents = db.exec(
      `SELECT id, type, status, current_task, started_at FROM agents ORDER BY id`,
    );
    if (agents.length === 0 || agents[0].values.length === 0) {
      console.log("No agents running.");
      return;
    }
    console.log("\nAgent Status:");
    console.log("─".repeat(60));
    for (const row of agents[0].values) {
      console.log(
        `  [${row[0]}] ${row[1]} — ${row[2]} | Task: ${row[3] ?? "idle"} | Since: ${row[4]}`,
      );
    }
  });

program.parse();
