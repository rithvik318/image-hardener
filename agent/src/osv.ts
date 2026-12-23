const ENDPOINT = "https://api.osv.dev/v1/querybatch";
/** The most queries OSV accepts in one batch. */
export const OSV_BATCH_LIMIT = 1000;

export interface PackageVersion {
  ecosystem: string;
  name: string;
  version: string;
}

export interface OsvResult {
  status: "ok" | "skipped_no_packages" | "error";
  packages: number;
  /** Distinct advisory ids that affect the queried packages. */
  advisories: string[];
  error?: string;
}

interface OsvQuery {
  package: { ecosystem: string; name: string };
  version: string;
  page_token?: string;
}

interface OsvBatch {
  queries: OsvQuery[];
}

interface OsvBatchResponse {
  results?: { vulns?: { id: string }[]; next_page_token?: string }[];
}

/** Splits the inventory into valid batches. No usable packages, no request. */
export function buildOsvBatches(
  packages: readonly PackageVersion[],
): OsvBatch[] {
  const unique = new Map<string, PackageVersion>();
  for (const item of packages) {
    if (item.ecosystem && item.name && item.version) {
      unique.set(`${item.ecosystem}|${item.name}|${item.version}`, item);
    }
  }
  const queries = [...unique.values()].map(({ ecosystem, name, version }) => ({
    package: { ecosystem, name },
    version,
  }));
  const batches: OsvBatch[] = [];
  for (let start = 0; start < queries.length; start += OSV_BATCH_LIMIT) {
    batches.push({ queries: queries.slice(start, start + OSV_BATCH_LIMIT) });
  }
  return batches;
}

export function parseOsvAdvisories(body: OsvBatchResponse): string[] {
  return (body.results ?? []).flatMap((result) =>
    (result.vulns ?? []).map((vulnerability) => vulnerability.id),
  );
}

/** Long answers come in pages. This asks for the next page of each one. */
export function nextPage(
  batch: OsvBatch,
  body: OsvBatchResponse,
): OsvBatch | undefined {
  const queries = batch.queries.flatMap((query, index) => {
    const token = body.results?.[index]?.next_page_token;
    return token ? [{ ...query, page_token: token }] : [];
  });
  return queries.length > 0 ? { queries } : undefined;
}

export async function queryOsv(
  packages: readonly PackageVersion[],
  request: typeof fetch = fetch,
): Promise<OsvResult> {
  const batches = buildOsvBatches(packages);
  const count = batches.reduce((sum, batch) => sum + batch.queries.length, 0);
  if (count === 0) {
    return { status: "skipped_no_packages", packages: 0, advisories: [] };
  }
  const advisories = new Set<string>();
  try {
    const pending = [...batches];
    for (let batch = pending.shift(); batch; batch = pending.shift()) {
      const response = await request(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(batch),
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error(`OSV returned ${response.status}`);
      const body = (await response.json()) as OsvBatchResponse;
      for (const id of parseOsvAdvisories(body)) advisories.add(id);
      const next = nextPage(batch, body);
      if (next) pending.push(next);
    }
  } catch (error) {
    return {
      status: "error",
      packages: count,
      advisories: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
  return { status: "ok", packages: count, advisories: [...advisories] };
}
