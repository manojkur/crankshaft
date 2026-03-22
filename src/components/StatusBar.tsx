import React from "react";
import { Box, Text } from "ink";
import { formatTokens, type UsageSnapshot } from "../core/usage.js";

interface StatusBarProps {
  usage: UsageSnapshot | null;
  agentCount: number;
  totalCommits: number;
  isPaused: boolean;
  cycle: number;
  planType: string;
}

const PLAN_LABELS: Record<string, string> = {
  pro: "Pro",
  max_5x: "Max 5x",
  max_20x: "Max 20x",
};

function UsageBar({ percent }: { percent: number }) {
  const width = 20;
  const filled = Math.round((percent / 100) * width);
  const empty = width - filled;

  let color: string;
  if (percent >= 80) color = "red";
  else if (percent >= 60) color = "yellow";
  else color = "green";

  const bar = "\u2588".repeat(filled) + "\u2591".repeat(empty);

  return (
    <Text>
      <Text color={color}>{bar}</Text>
      <Text color={color}> {percent.toFixed(1)}%</Text>
    </Text>
  );
}

export function StatusBar({
  usage,
  agentCount,
  totalCommits,
  isPaused,
  cycle,
  planType,
}: StatusBarProps) {
  return (
    <Box
      borderStyle="single"
      borderColor={isPaused ? "yellow" : "green"}
      paddingX={1}
      justifyContent="space-between"
      gap={2}
    >
      {/* Plan type */}
      <Box gap={1}>
        <Text bold dimColor>
          PLAN:
        </Text>
        <Text color="cyan">{PLAN_LABELS[planType] ?? planType}</Text>
      </Box>

      {/* Usage meter */}
      <Box gap={1}>
        <Text bold dimColor>
          USAGE:
        </Text>
        <UsageBar percent={usage?.estimatedUsagePercent ?? 0} />
      </Box>

      {/* Token counts */}
      <Box gap={1}>
        <Text dimColor>IN:</Text>
        <Text>{formatTokens(usage?.tokensIn5hrWindow ?? 0)}</Text>
        <Text dimColor>OUT:</Text>
        <Text>{formatTokens(usage?.tokensOut5hrWindow ?? 0)}</Text>
      </Box>

      {/* Agent count */}
      <Box gap={1}>
        <Text dimColor>AGENTS:</Text>
        <Text color="cyan">{agentCount}</Text>
      </Box>

      {/* Commits */}
      <Box gap={1}>
        <Text dimColor>COMMITS:</Text>
        <Text color="green">{totalCommits}</Text>
      </Box>

      {/* Cycle */}
      <Box gap={1}>
        <Text dimColor>CYCLES:</Text>
        <Text>{cycle}</Text>
      </Box>

      {/* Cost */}
      <Box gap={1}>
        <Text dimColor>EST COST:</Text>
        <Text>${(usage?.totalCostEstimate ?? 0).toFixed(2)}</Text>
      </Box>
    </Box>
  );
}
