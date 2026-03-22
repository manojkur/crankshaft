import { execSync } from "node:child_process";
import chalk from "chalk";
import figures from "figures";

interface CheckResult {
  name: string;
  found: boolean;
  version?: string;
  path?: string;
  required: boolean;
  installHint: string;
}

function checkCommand(
  name: string,
  command: string,
  required: boolean,
  installHint: string,
): CheckResult {
  try {
    const version = execSync(`${command} --version 2>&1`, {
      encoding: "utf-8",
      timeout: 5000,
    }).trim().split("\n")[0];

    const path = execSync(`which ${command} 2>/dev/null`, {
      encoding: "utf-8",
      timeout: 5000,
    }).trim();

    return { name, found: true, version, path, required, installHint };
  } catch {
    return { name, found: false, required, installHint };
  }
}

export async function setup() {
  console.log(chalk.bold("\n⚙  Crankshaft Setup\n"));
  console.log("Checking prerequisites...\n");

  const checks: CheckResult[] = [
    checkCommand("Git", "git", true, "https://git-scm.com/downloads"),
    checkCommand("Node.js", "node", true, "https://nodejs.org/"),
    checkCommand(
      "Claude Code CLI",
      "claude",
      false,
      "npm install -g @anthropic-ai/claude-code",
    ),
    checkCommand(
      "Codex CLI",
      "codex",
      false,
      "npm install -g @openai/codex",
    ),
    checkCommand("tmux", "tmux", false, "brew install tmux"),
    checkCommand("GitHub CLI", "gh", false, "brew install gh"),
  ];

  let allGood = true;
  let hasAnyAgent = false;

  for (const check of checks) {
    if (check.found) {
      console.log(
        `  ${chalk.green(figures.tick)} ${check.name}: ${chalk.dim(check.version)} ${chalk.dim(`(${check.path})`)}`,
      );
      if (check.name === "Claude Code CLI" || check.name === "Codex CLI") {
        hasAnyAgent = true;
      }
    } else if (check.required) {
      console.log(
        `  ${chalk.red(figures.cross)} ${check.name}: ${chalk.red("NOT FOUND")} ${chalk.dim(`→ ${check.installHint}`)}`,
      );
      allGood = false;
    } else {
      console.log(
        `  ${chalk.yellow(figures.warning)} ${check.name}: ${chalk.yellow("not found")} ${chalk.dim(`→ ${check.installHint}`)}`,
      );
    }
  }

  if (!hasAnyAgent) {
    console.log(
      chalk.yellow(
        "\n⚠  No AI agent CLI found. Install at least one of: Claude Code CLI, Codex CLI",
      ),
    );
    allGood = false;
  }

  // Check if claude is logged in
  const claudeCheck = checks.find((c) => c.name === "Claude Code CLI");
  if (claudeCheck?.found) {
    try {
      execSync("claude --version", { encoding: "utf-8", timeout: 10000 });
      console.log(
        `\n  ${chalk.green(figures.tick)} Claude Code CLI is accessible`,
      );
    } catch {
      console.log(
        `\n  ${chalk.yellow(figures.warning)} Claude Code CLI found but may need authentication`,
      );
    }
  }

  // Check if codex is logged in
  const codexCheck = checks.find((c) => c.name === "Codex CLI");
  if (codexCheck?.found) {
    try {
      execSync("codex --version", { encoding: "utf-8", timeout: 10000 });
      console.log(
        `\n  ${chalk.green(figures.tick)} Codex CLI is accessible`,
      );
    } catch {
      console.log(
        `\n  ${chalk.yellow(figures.warning)} Codex CLI found but may need authentication`,
      );
    }
  }

  if (allGood) {
    console.log(chalk.green("\n✓ All prerequisites met. Run `crankshaft start` to begin.\n"));
  } else {
    console.log(
      chalk.red("\n✗ Some prerequisites are missing. Install them and re-run `crankshaft setup`.\n"),
    );
    process.exit(1);
  }
}
