import type { Config } from "./config.js";

export interface SonarIssue {
  key: string;
  rule: string;
  severity: string;
  message: string;
  /** File and line, for example `agent/src/cli.ts:32`. */
  location: string;
}

export interface SonarStatus {
  projectKey: string;
  qualityGate: string;
  failedConditions: string[];
  openIssues: number;
  issues: SonarIssue[];
}

interface QualityGateResponse {
  projectStatus?: {
    status?: string;
    conditions?: { status: string; metricKey: string }[];
  };
}

interface IssueSearchResponse {
  total?: number;
  issues?: {
    key: string;
    rule: string;
    severity: string;
    message: string;
    component: string;
    line?: number;
  }[];
}

export function parseQualityGate(
  body: QualityGateResponse,
): Pick<SonarStatus, "qualityGate" | "failedConditions"> {
  const gate = body.projectStatus;
  if (!gate?.status) {
    throw new Error("SonarQube Cloud response has no projectStatus.status");
  }
  return {
    qualityGate: gate.status,
    failedConditions: (gate.conditions ?? [])
      .filter((condition) => condition.status === "ERROR")
      .map((condition) => condition.metricKey),
  };
}

export function parseIssues(
  body: IssueSearchResponse,
): Pick<SonarStatus, "openIssues" | "issues"> {
  if (typeof body.total !== "number") {
    throw new TypeError("SonarQube Cloud response has no issue total");
  }
  return {
    openIssues: body.total,
    issues: (body.issues ?? []).map((issue) => {
      const file = issue.component.split(":").at(-1);
      return {
        key: issue.key,
        rule: issue.rule,
        severity: issue.severity,
        message: issue.message,
        location: issue.line ? `${file}:${issue.line}` : `${file}`,
      };
    }),
  };
}

/** Reads the project's quality gate and open issues from SonarQube Cloud. */
export async function fetchSonarStatus(
  { host, projectKey, token }: Config["sonar"],
  request: typeof fetch = fetch,
): Promise<SonarStatus> {
  const get = async <T>(route: string, params: Record<string, string>) => {
    const url = new URL(route, host);
    url.search = new URLSearchParams(params).toString();
    const response = await request(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      throw new Error(`SonarQube Cloud ${route} returned ${response.status}`);
    }
    return (await response.json()) as T;
  };

  const [gate, issues] = await Promise.all([
    get<QualityGateResponse>("/api/qualitygates/project_status", {
      projectKey,
    }),
    get<IssueSearchResponse>("/api/issues/search", {
      componentKeys: projectKey,
      resolved: "false",
      ps: "100",
    }),
  ]);
  return { projectKey, ...parseQualityGate(gate), ...parseIssues(issues) };
}
