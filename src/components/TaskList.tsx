import React, { useState, useEffect } from "react";
import { Box, Text, useInput } from "ink";
import type { Database } from "sql.js";

interface TaskListProps {
  db: Database;
}

interface Task {
  id: number;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  assignedAgentId: number | null;
  createdAt: string;
}

export function TaskList({ db }: TaskListProps) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [filter, setFilter] = useState<string>("all");

  useEffect(() => {
    const refresh = () => {
      const where =
        filter === "all"
          ? ""
          : `WHERE status = '${filter}'`;
      const result = db.exec(
        `SELECT id, title, description, status, priority, assigned_agent_id, created_at
         FROM tasks
         ${where}
         ORDER BY
           CASE priority
             WHEN 'urgent' THEN 0
             WHEN 'high' THEN 1
             WHEN 'normal' THEN 2
             WHEN 'low' THEN 3
           END,
           created_at DESC
         LIMIT 50`,
      );
      if (result.length > 0) {
        setTasks(
          result[0].values.map((row: unknown[]) => ({
            id: row[0] as number,
            title: row[1] as string,
            description: row[2] as string | null,
            status: row[3] as string,
            priority: row[4] as string,
            assignedAgentId: row[5] as number | null,
            createdAt: row[6] as string,
          })),
        );
      } else {
        setTasks([]);
      }
    };

    refresh();
    const interval = setInterval(refresh, 3000);
    return () => clearInterval(interval);
  }, [db, filter]);

  useInput((input, key) => {
    if (key.upArrow) {
      setSelectedIndex((i) => Math.max(0, i - 1));
    }
    if (key.downArrow) {
      setSelectedIndex((i) => Math.min(tasks.length - 1, i + 1));
    }
    if (input === "f") {
      const filters = ["all", "pending", "in_progress", "completed", "blocked"];
      const currentIdx = filters.indexOf(filter);
      setFilter(filters[(currentIdx + 1) % filters.length]);
      setSelectedIndex(0);
    }
  });

  const STATUS_ICONS: Record<string, string> = {
    pending: "○",
    in_progress: "◉",
    completed: "●",
    blocked: "✗",
    cancelled: "—",
  };

  const STATUS_COLORS: Record<string, string> = {
    pending: "yellow",
    in_progress: "cyan",
    completed: "green",
    blocked: "red",
    cancelled: "gray",
  };

  const PRIORITY_BADGES: Record<string, string> = {
    urgent: "!!!",
    high: "!!",
    normal: "",
    low: "~",
  };

  return (
    <Box flexDirection="column">
      <Box gap={2}>
        <Text bold>Tasks ({tasks.length})</Text>
        <Text dimColor>
          Filter: {filter} [f] to cycle
        </Text>
      </Box>

      {tasks.length === 0 ? (
        <Box marginTop={1}>
          <Text dimColor>
            No tasks. Add tasks via `crankshaft chat "task description"` or the Chat panel.
          </Text>
        </Box>
      ) : (
        <Box flexDirection="column" marginTop={1}>
          {tasks.map((task, index) => (
            <Box key={task.id} gap={1} marginBottom={0}>
              <Text color={index === selectedIndex ? "white" : "gray"}>
                {index === selectedIndex ? ">" : " "}
              </Text>
              <Text color={STATUS_COLORS[task.status] ?? "white"}>
                {STATUS_ICONS[task.status] ?? "?"}
              </Text>
              <Text
                bold={index === selectedIndex}
                dimColor={task.status === "completed"}
              >
                {task.title.slice(0, 80)}
              </Text>
              {PRIORITY_BADGES[task.priority] && (
                <Text color={task.priority === "urgent" ? "red" : "yellow"}>
                  {PRIORITY_BADGES[task.priority]}
                </Text>
              )}
              {task.assignedAgentId && (
                <Text dimColor>
                  [Agent {task.assignedAgentId}]
                </Text>
              )}
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
}
