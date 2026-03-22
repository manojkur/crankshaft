import React, { useState, useEffect, useCallback } from "react";
import { Box, Text, useApp, useInput } from "ink";
import type { Database } from "sql.js";
import { Orchestrator, type OrchestratorState } from "../core/orchestrator.js";
import { AgentPanel } from "./AgentPanel.js";
import { ReviewQueue } from "./ReviewQueue.js";
import { ChatPanel } from "./ChatPanel.js";
import { StatusBar } from "./StatusBar.js";
import { TaskList } from "./TaskList.js";
import { HelpBar } from "./HelpBar.js";
import type { AgentEvent } from "../core/agent.js";

interface AppProps {
  projectPath: string;
  agentCount: number;
  usageLimit: number;
  planType: string;
  claudeOnly: boolean;
  codexOnly: boolean;
  useWorktrees: boolean;
  autoCommitEnabled: boolean;
  autoPushEnabled: boolean;
  useTmux: boolean;
  watchInbox: boolean;
  db: Database;
}

type ActivePanel = "agents" | "review" | "chat" | "tasks";

export function App({
  projectPath,
  agentCount,
  usageLimit,
  planType,
  claudeOnly,
  codexOnly,
  useWorktrees,
  autoCommitEnabled,
  autoPushEnabled,
  useTmux,
  watchInbox,
  db,
}: AppProps) {
  const { exit } = useApp();
  const [orchestrator] = useState(
    () =>
      new Orchestrator(
        {
          projectPath,
          agentCount,
          usageLimit,
          claudeOnly,
          codexOnly,
          planType,
          useWorktrees,
          autoCommitEnabled,
          autoPushEnabled,
          useTmux,
          watchInbox,
        },
        db,
      ),
  );
  const [state, setState] = useState<OrchestratorState | null>(null);
  const [activePanel, setActivePanel] = useState<ActivePanel>("agents");
  const [logs, setLogs] = useState<string[]>([]);
  const [agentEvents, setAgentEvents] = useState<AgentEvent[]>([]);

  useEffect(() => {
    orchestrator.on("state", (s: OrchestratorState) => setState(s));
    orchestrator.on("log", (msg: string) => {
      setLogs((prev) => [
        ...prev.slice(-100),
        `[${new Date().toLocaleTimeString()}] ${msg}`,
      ]);
    });
    orchestrator.on("agentEvent", (event: AgentEvent) => {
      setAgentEvents((prev) => [...prev.slice(-200), event]);
    });

    orchestrator.start();

    return () => {
      orchestrator.stop();
    };
  }, [orchestrator]);

  useInput((input, key) => {
    if (input === "q" || (key.ctrl && input === "c")) {
      orchestrator.stop();
      exit();
    }
    if (input === "1") setActivePanel("agents");
    if (input === "2") setActivePanel("review");
    if (input === "3") setActivePanel("chat");
    if (input === "4") setActivePanel("tasks");
    if (input === "p") {
      if (state?.isPaused) {
        orchestrator.resumeAll();
      } else {
        orchestrator.pauseAll();
      }
    }
    if (input === "r" && activePanel === "agents") {
      orchestrator.runNextTask();
    }
  });

  const handleSendChat = useCallback(
    (message: string) => {
      db.run(
        `INSERT INTO instructions (message, priority, status) VALUES (?, 'normal', 'pending')`,
        [message],
      );
      setLogs((prev) => [
        ...prev,
        `[${new Date().toLocaleTimeString()}] Instruction queued: ${message}`,
      ]);
    },
    [db],
  );

  const handleReviewAction = useCallback(
    (id: number, action: "approved" | "rejected" | "deferred") => {
      db.run(
        `UPDATE review_queue SET status = ?, resolved_at = datetime('now'), resolved_by = 'human' WHERE id = ?`,
        [action, id],
      );
      setLogs((prev) => [
        ...prev,
        `[${new Date().toLocaleTimeString()}] Review item ${id}: ${action}`,
      ]);
    },
    [db],
  );

  return (
    <Box flexDirection="column" width="100%">
      {/* Header */}
      <Box
        borderStyle="double"
        borderColor="cyan"
        paddingX={1}
        justifyContent="center"
      >
        <Text bold color="cyan">
          {" "}CRANKSHAFT{" "}
        </Text>
        <Text dimColor> v0.1.0 </Text>
        <Text color={state?.isPaused ? "yellow" : "green"}>
          {state?.isPaused ? " PAUSED " : " RUNNING "}
        </Text>
        <Text dimColor> | plan: {state?.planType ?? planType} </Text>
        {state?.worktrees && state.worktrees.size > 0 && (
          <Text dimColor> | worktrees: {state.worktrees.size} </Text>
        )}
        {state?.watcherActive && (
          <Text dimColor> | inbox: on </Text>
        )}
      </Box>

      {/* Tab bar */}
      <Box paddingX={1} gap={2}>
        <Text
          bold={activePanel === "agents"}
          color={activePanel === "agents" ? "cyan" : "white"}
          underline={activePanel === "agents"}
        >
          [1] Agents
        </Text>
        <Text
          bold={activePanel === "review"}
          color={activePanel === "review" ? "yellow" : "white"}
          underline={activePanel === "review"}
        >
          [2] Review Queue
        </Text>
        <Text
          bold={activePanel === "chat"}
          color={activePanel === "chat" ? "green" : "white"}
          underline={activePanel === "chat"}
        >
          [3] Chat
        </Text>
        <Text
          bold={activePanel === "tasks"}
          color={activePanel === "tasks" ? "magenta" : "white"}
          underline={activePanel === "tasks"}
        >
          [4] Tasks
        </Text>
      </Box>

      {/* Main content */}
      <Box flexDirection="row" height={30}>
        {/* Left panel: active content */}
        <Box
          flexDirection="column"
          width="65%"
          borderStyle="round"
          borderColor={
            activePanel === "agents"
              ? "cyan"
              : activePanel === "review"
                ? "yellow"
                : activePanel === "chat"
                  ? "green"
                  : "magenta"
          }
          paddingX={1}
        >
          {activePanel === "agents" && (
            <AgentPanel agents={state?.agents ?? []} events={agentEvents} />
          )}
          {activePanel === "review" && (
            <ReviewQueue db={db} onAction={handleReviewAction} />
          )}
          {activePanel === "chat" && (
            <ChatPanel db={db} onSend={handleSendChat} />
          )}
          {activePanel === "tasks" && <TaskList db={db} />}
        </Box>

        {/* Right panel: logs */}
        <Box
          flexDirection="column"
          width="35%"
          borderStyle="round"
          borderColor="gray"
          paddingX={1}
        >
          <Text bold color="white">
            Activity Log
          </Text>
          <Box flexDirection="column" marginTop={1}>
            {logs.slice(-20).map((log, i) => (
              <Text key={i} dimColor wrap="truncate">
                {log}
              </Text>
            ))}
            {logs.length === 0 && (
              <Text dimColor>
                No activity yet. Press [r] to run next task.
              </Text>
            )}
          </Box>
        </Box>
      </Box>

      {/* Status bar */}
      <StatusBar
        usage={state?.usage ?? null}
        agentCount={state?.agents?.length ?? 0}
        totalCommits={state?.totalCommits ?? 0}
        isPaused={state?.isPaused ?? false}
        cycle={state?.currentCycle ?? 0}
        planType={state?.planType ?? planType}
      />

      {/* Help bar */}
      <HelpBar />
    </Box>
  );
}
