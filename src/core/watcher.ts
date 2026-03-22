import { watch } from "chokidar";
import { readFileSync, mkdirSync, existsSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { EventEmitter } from "node:events";
import type { Database } from "sql.js";
import { saveDb } from "../db/index.js";

/**
 * File watcher for dropping instruction files into a directory.
 *
 * Watch directory: ~/.crankshaft/inbox/
 *
 * Supported file formats:
 * - .txt files: entire content is treated as an instruction
 * - .json files: { "message": "...", "priority": "normal|high|urgent|low" }
 * - .md files: entire content is treated as an instruction
 *
 * Files are read, parsed into instructions, and inserted into the DB.
 * Processed files are renamed with a .done suffix.
 */

const INBOX_DIR = join(homedir(), ".crankshaft", "inbox");

export interface WatcherEvent {
  type: "instruction_added" | "error";
  message: string;
  file?: string;
}

export class InstructionWatcher extends EventEmitter {
  private db: Database;
  private watcher: ReturnType<typeof watch> | null = null;
  private inboxDir: string;

  constructor(db: Database, inboxDir?: string) {
    super();
    this.db = db;
    this.inboxDir = inboxDir ?? INBOX_DIR;
  }

  start() {
    // Ensure inbox directory exists
    mkdirSync(this.inboxDir, { recursive: true });

    // Process existing files first
    this.processExistingFiles();

    // Watch for new files
    this.watcher = watch(this.inboxDir, {
      ignoreInitial: true,
      awaitWriteFinish: {
        stabilityThreshold: 500,
        pollInterval: 100,
      },
    });

    this.watcher.on("add", (filePath) => {
      this.processFile(filePath);
    });

    this.watcher.on("change", (filePath) => {
      // Re-process changed files (in case user edits a file)
      if (!filePath.endsWith(".done")) {
        this.processFile(filePath);
      }
    });

    this.watcher.on("error", (error) => {
      this.emit("event", {
        type: "error",
        message: `Watcher error: ${error instanceof Error ? error.message : String(error)}`,
      } satisfies WatcherEvent);
    });
  }

  stop() {
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
  }

  private processExistingFiles() {
    if (!existsSync(this.inboxDir)) return;

    try {
      const files = readdirSync(this.inboxDir);
      for (const file of files) {
        if (file.endsWith(".done")) continue;
        const filePath = join(this.inboxDir, file);
        this.processFile(filePath);
      }
    } catch {
      // Inbox might not exist yet
    }
  }

  private processFile(filePath: string) {
    try {
      // Skip processed files
      if (filePath.endsWith(".done")) return;

      const content = readFileSync(filePath, "utf-8").trim();
      if (!content) return;

      let message: string;
      let priority: string = "normal";

      if (filePath.endsWith(".json")) {
        try {
          const parsed = JSON.parse(content);
          message = parsed.message ?? parsed.instruction ?? parsed.task ?? content;
          priority = parsed.priority ?? "normal";

          // Validate priority
          if (!["low", "normal", "high", "urgent"].includes(priority)) {
            priority = "normal";
          }
        } catch {
          // Not valid JSON, treat as plain text
          message = content;
        }
      } else {
        // .txt, .md, or any other extension
        message = content;
      }

      // Insert into DB
      this.db.run(
        `INSERT INTO instructions (message, priority, status) VALUES (?, ?, 'pending')`,
        [message, priority],
      );
      saveDb(this.db);

      // Rename to .done
      renameSync(filePath, `${filePath}.done`);

      this.emit("event", {
        type: "instruction_added",
        message: `Instruction from file: ${message.slice(0, 80)}`,
        file: filePath,
      } satisfies WatcherEvent);
    } catch (error) {
      this.emit("event", {
        type: "error",
        message: `Failed to process ${filePath}: ${error instanceof Error ? error.message : String(error)}`,
        file: filePath,
      } satisfies WatcherEvent);
    }
  }

  get watchDir(): string {
    return this.inboxDir;
  }
}
