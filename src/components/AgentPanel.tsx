import React from "react";
import { Box, Text } from "ink";
import type { Agent } from "../core/agent.js";
import type { AgentEvent } from "../core/agent.js";

interface AgentPanelProps {
  agents: Agent[];
  events: AgentEvent[];
}

const STATUS_COLORS: Record<string, string> = {
  idle: "gray",
  running: "green",
  paused: "yellow",
  error: "red",
  stopped: "gray",
};

const STATUS_ICONS: Record<string, string> = {
  idle: "○",
  running: "●",
  paused: "◉",
  error: "✗",
  stopped: "◌",
};

export function AgentPanel({ agents, events }: AgentPanelProps) {
  if (agents.length === 0) {
    return (
      <Box flexDirection="column">
        <Text bold>Agents</Text>
        <Text dimColor>No agents spawned. Press [r] to start a task.</Text>
      </Box>
    );
  }

  return (
    <Box flexDirection="column">
      <Text bold>Agents ({agents.length})</Text>
      <Box flexDirection="column" marginTop={1}>
        {agents.map((agent) => {
          const status = agent.currentStatus;
          const color = STATUS_COLORS[status] ?? "white";
          const icon = STATUS_ICONS[status] ?? "?";
          const agentEvents = events
            .filter((e) => e.agentId === agent.id && e.type === "output")
            .slice(-5);

          return (
            <Box key={agent.id} flexDirection="column" marginBottom={1}>
              <Box gap={1}>
                <Text color={color}>
                  {icon} Agent {agent.id}
                </Text>
                <Text dimColor>[{agent.type}]</Text>
                <Text color={color}>{status.toUpperCase()}</Text>
              </Box>
              {/* Recent output */}
              <Box
                flexDirection="column"
                marginLeft={2}
                borderStyle="single"
                borderColor="gray"
                paddingX={1}
                height={5}
              >
                {agentEvents.length > 0 ? (
                  agentEvents.map((e, i) => (
                    <Text key={i} dimColor wrap="truncate">
                      {e.data.slice(0, 120)}
                    </Text>
                  ))
                ) : (
                  <Text dimColor>Waiting for output...</Text>
                )}
              </Box>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}
