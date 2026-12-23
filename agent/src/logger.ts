import fs from "node:fs";
import path from "node:path";

export type LogMeta = Record<string, unknown>;

export class Logger {
  private readonly logFile: string;
  private readonly jsonlFile: string;

  constructor(runsDir: string, logFile?: string) {
    this.logFile = logFile ?? path.join(runsDir, "night-shift.log");
    this.jsonlFile = path.join(runsDir, "events.jsonl");
    fs.mkdirSync(runsDir, { recursive: true });
    fs.mkdirSync(path.dirname(this.logFile), { recursive: true });
  }

  info(message: string, meta?: LogMeta): void {
    this.write("info", message, meta);
  }

  warn(message: string, meta?: LogMeta): void {
    this.write("warn", message, meta);
  }

  error(message: string, meta?: LogMeta): void {
    this.write("error", message, meta);
  }

  private write(level: string, message: string, meta?: LogMeta): void {
    const timestamp = new Date().toISOString();
    const suffix = meta ? ` ${JSON.stringify(meta)}` : "";
    fs.appendFileSync(
      this.logFile,
      `[${timestamp}] [${level.toUpperCase()}] ${message}${suffix}\n`,
    );
    fs.appendFileSync(
      this.jsonlFile,
      `${JSON.stringify({ timestamp, level, message, ...meta })}\n`,
    );
  }
}
