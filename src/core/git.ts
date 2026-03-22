import { execSync } from "node:child_process";
import type { Database } from "sql.js";
import { saveDb } from "../db/index.js";

/**
 * Auto-commit and push functionality.
 * Detects uncommitted changes, creates commits, and pushes to remote.
 */

export interface CommitResult {
  hash: string;
  message: string;
  filesChanged: number;
  branch: string;
}

export interface PushResult {
  success: boolean;
  message: string;
  remote: string;
  branch: string;
}

/**
 * Check if there are uncommitted changes in the working directory.
 */
export function hasUncommittedChanges(cwd: string): boolean {
  try {
    const status = execSync("git status --porcelain", {
      cwd,
      encoding: "utf-8",
      stdio: "pipe",
    }).trim();
    return status.length > 0;
  } catch {
    return false;
  }
}

/**
 * Get a summary of changed files.
 */
export function getChangeSummary(cwd: string): string {
  try {
    const status = execSync("git status --porcelain", {
      cwd,
      encoding: "utf-8",
      stdio: "pipe",
    }).trim();

    if (!status) return "No changes";

    const lines = status.split("\n");
    const added = lines.filter((l) => l.startsWith("??") || l.startsWith("A")).length;
    const modified = lines.filter((l) => l.startsWith(" M") || l.startsWith("M")).length;
    const deleted = lines.filter((l) => l.startsWith(" D") || l.startsWith("D")).length;

    const parts: string[] = [];
    if (added > 0) parts.push(`${added} added`);
    if (modified > 0) parts.push(`${modified} modified`);
    if (deleted > 0) parts.push(`${deleted} deleted`);

    return parts.join(", ") || `${lines.length} files changed`;
  } catch {
    return "Unknown changes";
  }
}

/**
 * Auto-commit all changes with a generated message.
 */
export function autoCommit(
  cwd: string,
  agentId: number,
  taskSummary?: string,
): CommitResult | null {
  if (!hasUncommittedChanges(cwd)) return null;

  try {
    // Stage all changes
    execSync("git add -A", { cwd, encoding: "utf-8", stdio: "pipe" });

    // Generate commit message
    const changeSummary = getChangeSummary(cwd);
    const diffStat = execSync("git diff --cached --stat", {
      cwd,
      encoding: "utf-8",
      stdio: "pipe",
    }).trim();

    // Count files changed
    const filesChanged = diffStat.split("\n").length - 1;

    // Build message
    let message: string;
    if (taskSummary) {
      message = `[crankshaft/agent-${agentId}] ${taskSummary}\n\n${changeSummary}`;
    } else {
      message = `[crankshaft/agent-${agentId}] Auto-commit: ${changeSummary}`;
    }

    // Commit
    execSync(`git commit -m "${message.replace(/"/g, '\\"')}"`, {
      cwd,
      encoding: "utf-8",
      stdio: "pipe",
    });

    // Get the commit hash
    const hash = execSync("git rev-parse HEAD", {
      cwd,
      encoding: "utf-8",
      stdio: "pipe",
    }).trim();

    const branch = execSync("git rev-parse --abbrev-ref HEAD", {
      cwd,
      encoding: "utf-8",
      stdio: "pipe",
    }).trim();

    return { hash, message, filesChanged: Math.max(filesChanged, 0), branch };
  } catch (error) {
    return null;
  }
}

/**
 * Push the current branch to the remote.
 */
export function autoPush(
  cwd: string,
  remote: string = "origin",
): PushResult {
  try {
    const branch = execSync("git rev-parse --abbrev-ref HEAD", {
      cwd,
      encoding: "utf-8",
      stdio: "pipe",
    }).trim();

    // Check if remote exists
    try {
      execSync(`git remote get-url ${remote}`, {
        cwd,
        encoding: "utf-8",
        stdio: "pipe",
      });
    } catch {
      return {
        success: false,
        message: `Remote '${remote}' not found`,
        remote,
        branch,
      };
    }

    // Push with upstream tracking
    execSync(`git push -u ${remote} ${branch}`, {
      cwd,
      encoding: "utf-8",
      stdio: "pipe",
    });

    return {
      success: true,
      message: `Pushed to ${remote}/${branch}`,
      remote,
      branch,
    };
  } catch (error) {
    const branch = "unknown";
    return {
      success: false,
      message: `Push failed: ${error instanceof Error ? error.message : String(error)}`,
      remote,
      branch,
    };
  }
}

/**
 * Record a commit in the database.
 */
export function recordCommit(
  db: Database,
  agentId: number,
  result: CommitResult,
): void {
  db.run(
    `INSERT INTO commits (agent_id, commit_hash, branch, message, files_changed) VALUES (?, ?, ?, ?, ?)`,
    [agentId, result.hash, result.branch, result.message, result.filesChanged],
  );
  saveDb(db);
}

/**
 * Get the number of commits ahead of remote.
 */
export function commitsAheadOfRemote(
  cwd: string,
  remote: string = "origin",
): number {
  try {
    const branch = execSync("git rev-parse --abbrev-ref HEAD", {
      cwd,
      encoding: "utf-8",
      stdio: "pipe",
    }).trim();

    const count = execSync(
      `git rev-list ${remote}/${branch}..HEAD --count 2>/dev/null`,
      { cwd, encoding: "utf-8", stdio: "pipe" },
    ).trim();

    return parseInt(count, 10) || 0;
  } catch {
    return 0;
  }
}
