import fs from 'node:fs';
import path from 'node:path';

export class Logger {
  private logFile: string;
  private jsonlFile: string;

  constructor(runsDir: string = 'runs') {
    fs.mkdirSync(runsDir, { recursive: true });
    this.logFile = path.join(runsDir, 'night-shift.log');
    this.jsonlFile = path.join(runsDir, 'events.jsonl');
  }

  log(level: string, message: string, meta?: Record<string, any>) {
    const timestamp = new Date().toISOString();
    const line = `[${timestamp}] [${level.toUpperCase()}] ${message}${meta ? ' ' + JSON.stringify(meta) : ''}\n`;
    try {
      fs.appendFileSync(this.logFile, line, 'utf8');
    } catch {}

    const jsonEntry = JSON.stringify({ timestamp, level, message, ...meta }) + '\n';
    try {
      fs.appendFileSync(this.jsonlFile, jsonEntry, 'utf8');
    } catch {}
  }

  info(message: string, meta?: Record<string, any>) {
    this.log('info', message, meta);
  }

  warn(message: string, meta?: Record<string, any>) {
    this.log('warn', message, meta);
  }

  error(message: string, meta?: Record<string, any>) {
    this.log('error', message, meta);
  }
}

export const logger = new Logger();

