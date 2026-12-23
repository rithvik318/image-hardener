import { exec } from 'child_process';
import { promisify } from 'util';
import { logger } from '../logger.js';

const execAsync = promisify(exec);

export class AliasNormalizer {
  private canonicalMap = new Map<string, string>();

  public register(aliases: string[], primaryId: string) {
    const canonical = primaryId || aliases[0] || 'UNKNOWN';
    for (const a of aliases) {
      this.canonicalMap.set(a.toUpperCase(), canonical);
    }
    this.canonicalMap.set(primaryId.toUpperCase(), canonical);
  }

  public resolve(id: string): string {
    return this.canonicalMap.get(id.toUpperCase()) || id.toUpperCase();
  }
}

export async function runScannerWithRetry(cmd: string, timeoutMs = 30000): Promise<{ stdout: string; stderr: string; error?: string }> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const { stdout, stderr } = await execAsync(cmd, { timeout: timeoutMs });
      return { stdout, stderr };
    } catch (err: any) {
      logger.warn(`Scanner command failed (attempt ${attempt}/2): ${cmd}`, { error: err.message });
      if (attempt === 2) {
        return { stdout: '', stderr: err.message, error: err.message };
      }
    }
  }
  return { stdout: '', stderr: 'Max retries exceeded', error: 'Max retries exceeded' };
}

export async function measureImageSize(imageName: string): Promise<{ sizeBytes: number; sizeMb: number }> {
  try {
    const { stdout } = await execAsync(`docker image inspect --format '{{.Size}}' ${imageName}`);
    const sizeBytes = Number.parseInt(stdout.trim(), 10) || 0;
    const sizeMb = Number((sizeBytes / (1024 * 1024)).toFixed(2));
    return { sizeBytes, sizeMb };
  } catch (err: any) {
    logger.warn('Failed to inspect docker image size, defaulting to 0', { image: imageName, error: err.message });
    return { sizeBytes: 0, sizeMb: 0 };
  }
}

export function normalizeAndComputeConsensus(
  trivyVulns: any[],
  grypeVulns: any[],
  osvVulns: any[]
): { actionableCriticalHigh: number; fixAvailableCount: number; consensusBuckets: { '3/3': number; '2/3': number; '1/3': number }; sampleDisagreements: any[] } {
  const normalizer = new AliasNormalizer();

  for (const g of grypeVulns) {
    const primary = g.id;
    const aliases = [g.id, ...(g.relatedVulnerabilities || []).map((r: any) => r.id), ...(g.aliases || [])];
    normalizer.register(aliases, primary);
  }
  for (const o of osvVulns) {
    const primary = o.id;
    const aliases = [o.id, ...(o.aliases || [])];
    normalizer.register(aliases, primary);
  }
  for (const t of trivyVulns) {
    const primary = t.VulnerabilityID;
    const aliases = [t.VulnerabilityID, ...(t.PrimaryURL ? [t.PrimaryURL] : [])];
    normalizer.register(aliases, primary);
  }

  // Ensure cross-mapping if any item shares an alias
  for (const g of grypeVulns) {
    const primary = g.id;
    for (const r of (g.relatedVulnerabilities || [])) {
      normalizer.register([primary, r.id], primary);
    }
    for (const a of (g.aliases || [])) {
      normalizer.register([primary, a], primary);
    }
  }
  for (const o of osvVulns) {
    const primary = o.id;
    for (const a of (o.aliases || [])) {
      normalizer.register([primary, a], primary);
    }
  }

  const unified = new Map<string, { scanners: Set<string>; severity: string; fixAvailable: boolean; originalIds: Set<string> }>();

  const processItem = (scannerName: string, id: string, severity: string, fixAvailable: boolean) => {
    const canonical = normalizer.resolve(id);
    if (!unified.has(canonical)) {
      unified.set(canonical, { scanners: new Set(), severity: severity || 'UNKNOWN', fixAvailable, originalIds: new Set() });
    }
    const entry = unified.get(canonical)!;
    entry.scanners.add(scannerName);
    entry.originalIds.add(id);
    if (['CRITICAL', 'HIGH'].includes(severity.toUpperCase()) && !['CRITICAL', 'HIGH'].includes(entry.severity.toUpperCase())) {
      entry.severity = severity.toUpperCase();
    }
    if (fixAvailable) entry.fixAvailable = true;
  };

  for (const t of trivyVulns) {
    processItem('trivy', t.VulnerabilityID || 'UNKNOWN', t.Severity || 'UNKNOWN', !!t.FixedVersion);
  }
  for (const g of grypeVulns) {
    processItem('grype', g.id || 'UNKNOWN', g.severities?.[0]?.value || g.severity || 'UNKNOWN', !!g.fix?.versions?.length);
  }
  for (const o of osvVulns) {
    const sev = o.database_specific?.severity || 'UNKNOWN';
    const fixed = (o.affected || []).some((aff: any) => aff.ranges?.some((r: any) => r.events?.some((e: any) => e.fixed)));
    processItem('osv', o.id || 'UNKNOWN', sev, fixed);
  }

  let bucket3_3 = 0;
  let bucket2_3 = 0;
  let bucket1_3 = 0;
  let actionableCriticalHigh = 0;
  let fixAvailableCount = 0;
  const sampleDisagreements: any[] = [];

  for (const [canonical, data] of unified.entries()) {
    if (['CRITICAL', 'HIGH'].includes(data.severity.toUpperCase())) {
      actionableCriticalHigh++;
    }
    if (data.fixAvailable) {
      fixAvailableCount++;
    }

    const count = data.scanners.size;
    if (count === 3) bucket3_3++;
    else if (count === 2) bucket2_3++;
    else {
      bucket1_3++;
      if (sampleDisagreements.length < 5) {
        sampleDisagreements.push({
          canonical,
          scanners: Array.from(data.scanners),
          originalIds: Array.from(data.originalIds),
          severity: data.severity
        });
      }
    }
  }

  return {
    actionableCriticalHigh,
    fixAvailableCount,
    consensusBuckets: { '3/3': bucket3_3, '2/3': bucket2_3, '1/3': bucket1_3 },
    sampleDisagreements
  };
}
