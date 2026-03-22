import React from "react";
import { Box, Text } from "ink";

export function HelpBar() {
  return (
    <Box paddingX={1} gap={2}>
      <Text dimColor>
        <Text bold color="white">q</Text> quit
      </Text>
      <Text dimColor>
        <Text bold color="white">1-4</Text> panels
      </Text>
      <Text dimColor>
        <Text bold color="white">p</Text> pause/resume
      </Text>
      <Text dimColor>
        <Text bold color="white">r</Text> run next task
      </Text>
      <Text dimColor>
        <Text bold color="white">a/x/d</Text> approve/reject/defer
      </Text>
      <Text dimColor>
        <Text bold color="white">f</Text> filter tasks
      </Text>
    </Box>
  );
}
