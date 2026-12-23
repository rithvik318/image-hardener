import {
  createMemoryRecord,
  FileMemoryStore,
} from "@future-agi/omega-memory";
import {
  type AgentProcessContext,
  defineHarness,
  type HarnessHandle,
} from "@future-agi/omega-sdk";
import path from "node:path";
import type { Logger } from "./logger.js";

const WORKSPACE = "image-hardener";

export const AGENTS = {
  ScannerAgent:
    "Measures baseline images with Trivy and reads the SonarQube Cloud status",
  HardenerAgent: "Rewrites one Dockerfile with Tirion in an isolated worktree",
  VerifierAgent: "Builds, probes and rescans the candidate, then decides",
  ReporterAgent: "Writes the morning handover and the quarantine log",
} as const;

export type AgentName = keyof typeof AGENTS;

export interface HandoffKey {
  service: string;
  commitSha: string;
  cycle: number;
}

export interface Failure {
  service: string;
  commitSha: string;
  strategy: string;
  reason: string;
}

type AgentContext = Pick<
  AgentProcessContext,
  "recordSpend" | "verify"
>;

export type AgentTask<T> = (context: AgentContext) => Promise<T>;

type StoredRecord = Awaited<ReturnType<FileMemoryStore["list"]>>[number];

/**
 * The Omega layer. Every agent runs as an Omega process inside one durable
 * harness, and every handoff is an Omega memory record that outlives a crash.
 */
export class OmegaRuntime {
  private sequence = 0;

  private constructor(
    private readonly harness: HarnessHandle,
    private readonly memory: FileMemoryStore,
    private readonly logger: Logger,
  ) {}

  static async open(runsDir: string, logger: Logger): Promise<OmegaRuntime> {
    const rootDir = path.join(runsDir, "omega");
    const harness = await defineHarness({
      name: WORKSPACE,
      rootDir: path.join(rootDir, "harness"),
      sandbox: "local",
    }).start();
    const memory = new FileMemoryStore(path.join(rootDir, "memory.json"));
    const runtime = new OmegaRuntime(harness, memory, logger);
    const records = await runtime.records();
    runtime.sequence = records.length;
    logger.info("Omega runtime ready", {
      agents: Object.keys(AGENTS),
      durable: harness.durable,
      memoryRecords: records.length,
    });
    return runtime;
  }

  /** Runs one named agent as an Omega process and returns what it produced. */
  async runAgent<T>(
    name: AgentName,
    subject: string,
    task: AgentTask<T>,
    maxTokens?: number,
  ): Promise<T> {
    this.logger.info(`${name} started`, { subject });
    const result = await this.harness
      .defineAgentProcess<{ output: T }>({
        name,
        duty: AGENTS[name],
        budget: maxTokens === undefined ? undefined : { maxTokens },
        main: async (context) => ({ output: await task(context) }),
      })
      .start();
    const status = result.record.status;
    if (result.error || !result.value || status !== "stopped") {
      const reason = result.error?.message ?? `process ended as ${status}`;
      this.logger.error(`${name} failed`, { subject, status, reason });
      throw result.error ?? new Error(`${name} ${reason}`);
    }
    this.logger.info(`${name} finished`, {
      subject,
      receipts: result.receipts.map((receipt) => receipt.status),
      promotions: result.promotions.map((promotion) => promotion.decision),
    });
    return result.value.output;
  }

  /** Persists the output of one agent as the input of the next. */
  async handoff(
    from: AgentName,
    to: AgentName,
    key: HandoffKey,
    payload: object,
  ): Promise<void> {
    const memoryId = await this.save(
      "handoff",
      `${from} handed ${key.service} to ${to}`,
      { from, to, ...key, payload },
      from,
    );
    this.logger.info(`Handoff ${from} -> ${to}`, { ...key, memoryId });
  }

  /** What was last handed to an agent for this service in this run, if any. */
  async findHandoff<T>(
    to: AgentName,
    key: HandoffKey,
  ): Promise<T | undefined> {
    const matches = (await this.records("handoff")).filter(
      ({ to: receiver, service, commitSha, cycle }) =>
        receiver === to &&
        service === key.service &&
        commitSha === key.commitSha &&
        cycle === key.cycle,
    );
    return matches.at(-1)?.payload as T | undefined;
  }

  async recordFailure(failure: Failure): Promise<void> {
    await this.save(
      "failure",
      `${failure.service} failed with ${failure.strategy}: ${failure.reason}`,
      { ...failure },
      "VerifierAgent",
    );
  }

  /** Strategies already tried and quarantined for this service and commit. */
  async failedStrategies(
    service: string,
    commitSha: string,
  ): Promise<string[]> {
    return (await this.records("failure"))
      .filter(
        (failure) =>
          failure.service === service && failure.commitSha === commitSha,
      )
      .map((failure) => String(failure.strategy));
  }

  /** Stores a project-level fact, such as the SonarQube status. */
  async remember(topic: string, summary: string, data: object): Promise<void> {
    const memoryId = await this.save(topic, summary, { data }, "ScannerAgent");
    this.logger.info(`Saved to Omega memory: ${topic}`, { memoryId, summary });
  }

  async recall<T>(topic: string): Promise<T | undefined> {
    return (await this.records(topic)).at(-1)?.data as T | undefined;
  }

  async close(): Promise<void> {
    await this.harness.stop();
  }

  private async save(
    topic: string,
    content: string,
    data: object,
    agentId: AgentName,
  ): Promise<string> {
    this.sequence += 1;
    const record = await this.memory.put(
      createMemoryRecord({
        scope: "workspace",
        workspaceId: WORKSPACE,
        agentId,
        kind: "episodic",
        content,
        tags: [topic],
        importance: 0.5,
        metadata: { sequence: this.sequence, entry: JSON.stringify(data) },
      }),
    );
    return record.id;
  }

  /** Records in the order they were written, optionally for one topic. */
  private async records(topic?: string): Promise<Record<string, unknown>[]> {
    const order = (record: StoredRecord) => Number(record.metadata?.sequence);
    const stored = await this.memory.list("workspace");
    return stored
      .filter((record) => !topic || record.tags.includes(topic))
      .sort((a, b) => order(a) - order(b))
      .map((record) => JSON.parse(String(record.metadata?.entry)));
  }
}
