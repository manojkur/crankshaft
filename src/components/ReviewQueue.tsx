import React, { useState, useEffect } from "react";
import { Box, Text, useInput } from "ink";
import type { Database } from "sql.js";

interface ReviewQueueProps {
  db: Database;
  onAction: (id: number, action: "approved" | "rejected" | "deferred") => void;
}

interface ReviewItem {
  id: number;
  type: string;
  summary: string;
  details: string | null;
  status: string;
  branchName: string | null;
  createdAt: string;
}

export function ReviewQueue({ db, onAction }: ReviewQueueProps) {
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);

  useEffect(() => {
    const refresh = () => {
      const result = db.exec(
        `SELECT id, type, summary, details, status, branch_name, created_at
         FROM review_queue
         WHERE status = 'pending'
         ORDER BY created_at DESC
         LIMIT 50`,
      );
      if (result.length > 0) {
        setItems(
          result[0].values.map((row: unknown[]) => ({
            id: row[0] as number,
            type: row[1] as string,
            summary: row[2] as string,
            details: row[3] as string | null,
            status: row[4] as string,
            branchName: row[5] as string | null,
            createdAt: row[6] as string,
          })),
        );
      } else {
        setItems([]);
      }
    };

    refresh();
    const interval = setInterval(refresh, 3000);
    return () => clearInterval(interval);
  }, [db]);

  useInput((input, key) => {
    if (items.length === 0) return;

    if (key.upArrow) {
      setSelectedIndex((i) => Math.max(0, i - 1));
    }
    if (key.downArrow) {
      setSelectedIndex((i) => Math.min(items.length - 1, i + 1));
    }
    if (input === "a") {
      onAction(items[selectedIndex].id, "approved");
    }
    if (input === "x") {
      onAction(items[selectedIndex].id, "rejected");
    }
    if (input === "d") {
      onAction(items[selectedIndex].id, "deferred");
    }
  });

  const TYPE_COLORS: Record<string, string> = {
    merge: "cyan",
    approval: "yellow",
    decision: "magenta",
    error: "red",
    info: "blue",
  };

  return (
    <Box flexDirection="column">
      <Text bold>Review Queue ({items.length} pending)</Text>

      {items.length === 0 ? (
        <Box marginTop={1}>
          <Text dimColor>No items pending review. All clear!</Text>
        </Box>
      ) : (
        <Box flexDirection="column" marginTop={1}>
          {items.map((item, index) => (
            <Box key={item.id} flexDirection="column" marginBottom={1}>
              <Box gap={1}>
                <Text color={index === selectedIndex ? "white" : "gray"}>
                  {index === selectedIndex ? ">" : " "}
                </Text>
                <Text
                  color={TYPE_COLORS[item.type] ?? "white"}
                  bold={index === selectedIndex}
                >
                  [{item.type.toUpperCase()}]
                </Text>
                <Text bold={index === selectedIndex}>{item.summary}</Text>
              </Box>
              {index === selectedIndex && item.details && (
                <Box marginLeft={4} flexDirection="column">
                  <Text dimColor wrap="wrap">
                    {item.details.slice(0, 300)}
                  </Text>
                  {item.branchName && (
                    <Text color="cyan">Branch: {item.branchName}</Text>
                  )}
                  <Box gap={2} marginTop={1}>
                    <Text color="green">[a]pprove</Text>
                    <Text color="red">[x] reject</Text>
                    <Text color="yellow">[d]efer</Text>
                  </Box>
                </Box>
              )}
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
}
