import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import type { Database } from "sql.js";

const CLAUDE_PROJECTS_DIR = join(homedir(), ".claude", "projects");
const ROLLING_WINDOW_MS = 5 * 60 * 60 * 1000; // 5 hours

// Approximate plan limits (tokens per 5-hour window)
// These are rough estimates — actual limits vary and aren't officially published
const PLAN_LIMITS: Record<string, { tokensPerWindow: number }> = {
  pro: { tokensPerWindow: 5_000_000 },
  max_5x: { tokensPerWindow: 25_000_000 },
  max_20x: { tokensPerWindow: 100_000_000 },
  team: { tokensPerWindow: 10_000_000 },
};

export interface UsageSnapshot {
  tokensIn5hrWindow: number;
  tokensOut5hrWindow: number;
  totalTokens5hrWindow: number;
  estimatedUsagePercent: number;
  sessionsActive: number;
  totalCostEstimate: number;
  lastUpdated: Date;
}

export interface SessionTokenEntry {
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  timestamp: number;
}

/**
 * Parse Claude Code JSONL logs from ~/.claude/projects/ to get token usage
 * over the last 5-hour rolling window.
 */
export function getClaudeUsageFromLogs(): SessionTokenEntry[] {
  const entries: SessionTokenEntry[] = [];
  const cutoff = Date.now() - ROLLING_WINDOW_MS;

  if (!existsSync(CLAUDE_PROJECTS_DIR)) return entries;

  try {
    const projectDirs = readdirSync(CLAUDE_PROJECTS_DIR, {
      withFileTypes: true,
    });

    for (const dir of projectDirs) {
      if (!dir.isDirectory()) continue;
      const projectDir = join(CLAUDE_PROJECTS_DIR, dir.name);

      const files = readdirSync(projectDir).filter((f) =>
        f.endsWith(".jsonl"),
      );

      for (const file of files) {
        const filePath = join(projectDir, file);
        try {
          const content = readFileSync(filePath, "utf-8");
          const lines = content.split("\n").filter((l) => l.trim());

          for (const line of lines) {
            try {
              const record = JSON.parse(line);
              const usage = record?.message?.usage ?? record?.usage;
              if (!usage) continue;

              // Get timestamp from record
              const ts = record.timestamp
                ? new Date(record.timestamp).getTime()
                : Date.now();

              if (ts < cutoff) continue;

              entries.push({
                inputTokens: usage.input_tokens ?? 0,
                outputTokens: usage.output_tokens ?? 0,
                cacheCreationTokens: usage.cache_creation_input_tokens ?? 0,
                cacheReadTokens: usage.cache_read_input_tokens ?? 0,
                timestamp: ts,
              });
            } catch {
              // Skip unparseable lines
            }
          }
        } catch {
          // Skip unreadable files
        }
      }
    }
  } catch {
    // CLAUDE_PROJECTS_DIR might not exist yet
  }

  return entries;
}

/**
 * Get usage from our internal tracking DB (covers both Claude and Codex).
 */
export function getDbUsage(db: Database): {
  tokensIn: number;
  tokensOut: number;
} {
  const cutoffIso = new Date(Date.now() - ROLLING_WINDOW_MS).toISOString();
  const result = db.exec(
    `SELECT COALESCE(SUM(tokens_in), 0) as tin, COALESCE(SUM(tokens_out), 0) as tout
     FROM usage_log WHERE recorded_at >= ?`,
    [cutoffIso],
  );
  if (result.length === 0 || result[0].values.length === 0) {
    return { tokensIn: 0, tokensOut: 0 };
  }
  return {
    tokensIn: result[0].values[0][0] as number,
    tokensOut: result[0].values[0][1] as number,
  };
}

/**
 * Compute a combined usage snapshot.
 */
export function getUsageSnapshot(
  db: Database,
  planType: string = "pro",
): UsageSnapshot {
  // Get Claude usage from JSONL logs
  const claudeEntries = getClaudeUsageFromLogs();
  const claudeTokensIn = claudeEntries.reduce(
    (sum, e) => sum + e.inputTokens + e.cacheCreationTokens,
    0,
  );
  const claudeTokensOut = claudeEntries.reduce(
    (sum, e) => sum + e.outputTokens,
    0,
  );

  // Get DB usage (our own tracking, includes Codex)
  const dbUsage = getDbUsage(db);

  // Combine (avoid double-counting claude — use max of JSONL vs DB)
  const tokensIn = Math.max(claudeTokensIn, dbUsage.tokensIn);
  const tokensOut = Math.max(claudeTokensOut, dbUsage.tokensOut);
  const total = tokensIn + tokensOut;

  const limit = PLAN_LIMITS[planType]?.tokensPerWindow ?? PLAN_LIMITS.pro.tokensPerWindow;
  const percent = Math.min(100, (total / limit) * 100);

  // Rough cost estimate (API pricing, for reference)
  const costEstimate =
    (tokensIn / 1_000_000) * 3 + (tokensOut / 1_000_000) * 15;

  // Count active sessions from DB
  const sessionsResult = db.exec(
    `SELECT COUNT(*) FROM agents WHERE status = 'running'`,
  );
  const sessionsActive =
    sessionsResult.length > 0
      ? (sessionsResult[0].values[0][0] as number)
      : 0;

  return {
    tokensIn5hrWindow: tokensIn,
    tokensOut5hrWindow: tokensOut,
    totalTokens5hrWindow: total,
    estimatedUsagePercent: Math.round(percent * 10) / 10,
    sessionsActive,
    totalCostEstimate: Math.round(costEstimate * 100) / 100,
    lastUpdated: new Date(),
  };
}

/**
 * Check if we should pause agents based on usage.
 */
export function shouldPauseAgents(
  db: Database,
  usageLimit: number = 80,
  planType: string = "pro",
): boolean {
  const snapshot = getUsageSnapshot(db, planType);
  return snapshot.estimatedUsagePercent >= usageLimit;
}

/**
 * Format token count for display.
 */
export function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return String(count);
}
