import React, { useState, useEffect } from "react";
import { Box, Text, useInput } from "ink";
import TextInput from "ink-text-input";
import type { Database } from "sql.js";

interface ChatPanelProps {
  db: Database;
  onSend: (message: string) => void;
}

interface Instruction {
  id: number;
  message: string;
  priority: string;
  status: string;
  createdAt: string;
  acknowledgedAt: string | null;
}

export function ChatPanel({ db, onSend }: ChatPanelProps) {
  const [inputValue, setInputValue] = useState("");
  const [instructions, setInstructions] = useState<Instruction[]>([]);

  useEffect(() => {
    const refresh = () => {
      const result = db.exec(
        `SELECT id, message, priority, status, created_at, acknowledged_at
         FROM instructions
         ORDER BY created_at DESC
         LIMIT 30`,
      );
      if (result.length > 0) {
        setInstructions(
          result[0].values.map((row: unknown[]) => ({
            id: row[0] as number,
            message: row[1] as string,
            priority: row[2] as string,
            status: row[3] as string,
            createdAt: row[4] as string,
            acknowledgedAt: row[5] as string | null,
          })),
        );
      } else {
        setInstructions([]);
      }
    };

    refresh();
    const interval = setInterval(refresh, 2000);
    return () => clearInterval(interval);
  }, [db]);

  const handleSubmit = (value: string) => {
    if (!value.trim()) return;
    onSend(value.trim());
    setInputValue("");
  };

  const STATUS_COLORS: Record<string, string> = {
    pending: "yellow",
    acknowledged: "cyan",
    completed: "green",
    cancelled: "red",
  };

  const PRIORITY_COLORS: Record<string, string> = {
    low: "gray",
    normal: "white",
    high: "yellow",
    urgent: "red",
  };

  return (
    <Box flexDirection="column">
      <Text bold>Instructions / Chat</Text>
      <Text dimColor>
        Send instructions to running agents. They'll be picked up automatically.
      </Text>

      {/* Message history */}
      <Box flexDirection="column" marginTop={1} height={18}>
        {instructions.length === 0 ? (
          <Text dimColor>
            No instructions yet. Type below to send one.
          </Text>
        ) : (
          [...instructions].reverse().slice(-15).map((instr) => (
            <Box key={instr.id} gap={1} marginBottom={0}>
              <Text
                color={STATUS_COLORS[instr.status] ?? "white"}
              >
                {instr.status === "pending"
                  ? "○"
                  : instr.status === "acknowledged"
                    ? "◉"
                    : instr.status === "completed"
                      ? "●"
                      : "✗"}
              </Text>
              <Text
                color={PRIORITY_COLORS[instr.priority] ?? "white"}
                dimColor={instr.status === "completed"}
              >
                {instr.message.slice(0, 100)}
              </Text>
              <Text dimColor>
                {instr.createdAt?.slice(11, 16) ?? ""}
              </Text>
            </Box>
          ))
        )}
      </Box>

      {/* Input */}
      <Box
        borderStyle="single"
        borderColor="green"
        paddingX={1}
        marginTop={1}
      >
        <Text color="green">{">"} </Text>
        <TextInput
          value={inputValue}
          onChange={setInputValue}
          onSubmit={handleSubmit}
          placeholder="Type an instruction and press Enter..."
        />
      </Box>
    </Box>
  );
}
