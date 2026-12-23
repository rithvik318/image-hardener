import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { Logger } from "../src/logger.js";

export function tempDir(t: TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "image-hardener-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function testLogger(dir: string): Logger {
  return new Logger(path.join(dir, "logs"));
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

/** A `fetch` that never touches the network and records what was asked. */
export function fakeFetch(
  answer: (url: URL, init?: RequestInit) => Response,
): { request: typeof fetch; calls: { url: URL; init?: RequestInit }[] } {
  const calls: { url: URL; init?: RequestInit }[] = [];
  const request = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    calls.push({ url, init });
    return answer(url, init);
  };
  return { request, calls };
}
