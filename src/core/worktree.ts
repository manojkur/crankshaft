import { execSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join, basename } from "node:path";

/**
 * Manages git worktrees for agent isolation.
 * Each agent gets its own worktree so they can work on different branches
 * without conflicting with each other.
 */

export interface WorktreeInfo {
  path: string;
  branch: string;
  agentId: number;
}

const WORKTREE_PREFIX = ".crankshaft-agent-";

/**
 * Create a git worktree for an agent.
 * Creates a new branch from the current HEAD and a worktree directory.
 */
export function createWorktree(
  projectPath: string,
  agentId: number,
  baseBranch?: string,
): WorktreeInfo {
  const timestamp = Date.now();
  const branch = `crankshaft/agent-${agentId}-${timestamp}`;
  const worktreePath = join(
    projectPath,
    `${WORKTREE_PREFIX}${agentId}`,
  );

  // Clean up existing worktree for this agent if it exists
  try {
    removeWorktree(projectPath, agentId);
  } catch {
    // No existing worktree, fine
  }

  // Determine base ref
  const base = baseBranch ?? getCurrentBranch(projectPath);

  // Create the worktree with a new branch
  execSync(
    `git worktree add -b "${branch}" "${worktreePath}" "${base}"`,
    { cwd: projectPath, encoding: "utf-8", stdio: "pipe" },
  );

  return { path: worktreePath, branch, agentId };
}

/**
 * Remove a worktree and its branch.
 */
export function removeWorktree(
  projectPath: string,
  agentId: number,
): void {
  const worktreePath = join(
    projectPath,
    `${WORKTREE_PREFIX}${agentId}`,
  );

  if (existsSync(worktreePath)) {
    try {
      execSync(`git worktree remove "${worktreePath}" --force`, {
        cwd: projectPath,
        encoding: "utf-8",
        stdio: "pipe",
      });
    } catch {
      // Force remove the directory if git worktree remove fails
      rmSync(worktreePath, { recursive: true, force: true });
      execSync("git worktree prune", {
        cwd: projectPath,
        encoding: "utf-8",
        stdio: "pipe",
      });
    }
  }

  // Clean up the branch
  try {
    const branches = execSync("git branch", {
      cwd: projectPath,
      encoding: "utf-8",
    });
    const agentBranches = branches
      .split("\n")
      .map((b) => b.trim().replace("* ", ""))
      .filter((b) => b.startsWith(`crankshaft/agent-${agentId}-`));

    for (const branch of agentBranches) {
      try {
        execSync(`git branch -D "${branch}"`, {
          cwd: projectPath,
          encoding: "utf-8",
          stdio: "pipe",
        });
      } catch {
        // Branch might be checked out elsewhere
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

/**
 * Merge a worktree branch back into the main branch.
 */
export function mergeWorktree(
  projectPath: string,
  worktree: WorktreeInfo,
  targetBranch?: string,
): { success: boolean; message: string; conflicted: boolean } {
  const target = targetBranch ?? getCurrentBranch(projectPath);

  try {
    // Check if the worktree branch has any commits ahead of target
    const ahead = execSync(
      `git rev-list "${target}..${worktree.branch}" --count`,
      { cwd: projectPath, encoding: "utf-8", stdio: "pipe" },
    ).trim();

    if (ahead === "0") {
      return { success: true, message: "No new commits to merge", conflicted: false };
    }

    // Try to merge
    try {
      execSync(
        `git merge "${worktree.branch}" --no-edit -m "Merge agent-${worktree.agentId} work from ${worktree.branch}"`,
        { cwd: projectPath, encoding: "utf-8", stdio: "pipe" },
      );
      return {
        success: true,
        message: `Merged ${ahead} commit(s) from agent ${worktree.agentId}`,
        conflicted: false,
      };
    } catch (mergeError) {
      // Merge conflict — abort and report
      execSync("git merge --abort", {
        cwd: projectPath,
        encoding: "utf-8",
        stdio: "pipe",
      });
      return {
        success: false,
        message: `Merge conflict merging ${worktree.branch} into ${target}`,
        conflicted: true,
      };
    }
  } catch (error) {
    return {
      success: false,
      message: `Merge failed: ${error instanceof Error ? error.message : String(error)}`,
      conflicted: false,
    };
  }
}

/**
 * List all crankshaft worktrees.
 */
export function listWorktrees(projectPath: string): WorktreeInfo[] {
  try {
    const output = execSync("git worktree list --porcelain", {
      cwd: projectPath,
      encoding: "utf-8",
      stdio: "pipe",
    });

    const worktrees: WorktreeInfo[] = [];
    const blocks = output.split("\n\n").filter((b) => b.trim());

    for (const block of blocks) {
      const lines = block.split("\n");
      const pathLine = lines.find((l) => l.startsWith("worktree "));
      const branchLine = lines.find((l) => l.startsWith("branch "));

      if (!pathLine || !branchLine) continue;

      const wtPath = pathLine.replace("worktree ", "");
      const branch = branchLine.replace("branch refs/heads/", "");
      const dirName = basename(wtPath);

      if (!dirName.startsWith(WORKTREE_PREFIX)) continue;

      const agentIdStr = dirName.replace(WORKTREE_PREFIX, "");
      const agentId = parseInt(agentIdStr, 10);
      if (isNaN(agentId)) continue;

      worktrees.push({ path: wtPath, branch, agentId });
    }

    return worktrees;
  } catch {
    return [];
  }
}

/**
 * Get the current branch name.
 */
export function getCurrentBranch(projectPath: string): string {
  return execSync("git rev-parse --abbrev-ref HEAD", {
    cwd: projectPath,
    encoding: "utf-8",
    stdio: "pipe",
  }).trim();
}

/**
 * Check if a path is inside a git repository.
 */
export function isGitRepo(path: string): boolean {
  try {
    execSync("git rev-parse --is-inside-work-tree", {
      cwd: path,
      encoding: "utf-8",
      stdio: "pipe",
    });
    return true;
  } catch {
    return false;
  }
}
