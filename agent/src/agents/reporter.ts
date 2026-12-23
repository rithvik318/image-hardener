import fs from "node:fs";
import path from "node:path";
import type { Logger } from "../logger.js";
import type { ServiceResult } from "../results.js";
import type { SonarStatus } from "../sonarClient.js";
import { buildSummary, type ShiftSummary, type SweepResult } from "../summary.js";

export interface ReportInput {
  commitSha: string;
  cycle: number;
  results: ServiceResult[];
  sonar?: SonarStatus;
  sweeps: SweepResult[];
}

const NOT_MEASURED = "not measured";

function change(before?: number, after?: number, unit = ""): string {
  if (before === undefined) return NOT_MEASURED;
  const end = after === undefined ? NOT_MEASURED : `${after}${unit}`;
  return `${before}${unit} → ${end}`;
}

function sonarLine(sonar: SonarStatus | undefined): string {
  if (!sonar) return "SonarQube Cloud: status could not be read";
  return `SonarQube Cloud: quality gate ${sonar.qualityGate}, ${sonar.openIssues} open issue(s)`;
}

function overview(summary: ShiftSummary, input: ReportInput): string[] {
  const { size, cves, consensus } = summary;
  const verdicts = Object.entries(summary.verdicts)
    .filter(([, count]) => count > 0)
    .map(([verdict, count]) => `${verdict} ${count}`);
  const compared = summary.consensusServices
    ? `3/3 ${consensus["3/3"]}, 2/3 ${consensus["2/3"]}, 1/3 ${consensus["1/3"]} (${summary.consensusServices} rescanned image(s))`
    : "no candidate was compared";
  return [
    `Finalized: ${summary.finalized}, quarantined: ${summary.quarantined}`,
    `Finalized image size: ${change(Number(size.before.toFixed(2)), Number(size.after.toFixed(2)), " MB")}`,
    `Critical and high findings in finalized images (Trivy): ${change(cves.before, cves.after)}`,
    `Verdicts: ${verdicts.join(", ") || "none"}`,
    `Scanner agreement on critical and high findings (Trivy, Grype, OSV): ${compared}`,
    sonarLine(input.sonar),
    `Maintenance sweeps: ${input.sweeps.length}`,
    `Tokens used by Tirion: ${summary.tokens}`,
  ];
}

const DISCLOSURES = [
  "Finalized means the image built, answered its health check and was rescanned. Nothing was merged or deployed.",
  "Quarantined services keep their original image. Their candidate numbers are not counted as savings.",
  "Findings that remain after hardening are still open.",
];

const COLUMNS = [
  "Service",
  "Status",
  "Strategy",
  "Size, baseline → candidate",
  "Critical + high, baseline → candidate",
  "Reason",
];

function rows(results: readonly ServiceResult[]): string[][] {
  return results.map((result) => [
    result.service,
    result.status,
    result.strategy,
    change(result.sizeMbBefore, result.candidateSizeMb, " MB"),
    change(result.cveBefore, result.cveAfter),
    result.reason,
  ]);
}

function sections(input: ReportInput) {
  const summary = buildSummary(input.results, input.sonar, input.sweeps);
  const quarantined = input.results
    .filter((result) => result.status === "quarantined")
    .map((result) => `${result.service} (${result.verdict}): ${result.reason}`);
  const lists: [title: string, items: string[]][] = [
    ["Summary", overview(summary, input)],
    ["Follow-up tasks", summary.followUps],
    ["Quarantine log", quarantined],
    ["What these results mean", DISCLOSURES],
  ];
  return lists.map(([title, items]) => ({
    title,
    items: items.length > 0 ? items : ["None"],
  }));
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function escapeCell(value: string): string {
  return value.replaceAll("|", String.raw`\|`).replaceAll("\n", " ");
}

export function renderMarkdown(input: ReportInput): string {
  const table = [COLUMNS, COLUMNS.map(() => "---"), ...rows(input.results)]
    .map((row) => `| ${row.map(escapeCell).join(" | ")} |`)
    .join("\n");
  const lists = sections(input)
    .map(
      ({ title, items }) =>
        `## ${title}\n\n${items.map((item) => `- ${item}`).join("\n")}`,
    )
    .join("\n\n");
  return `# ImageHardener morning report\n\nCommit \`${input.commitSha}\`, run ${input.cycle}\n\n## Services\n\n${table}\n\n${lists}\n`;
}

export function renderHtml(input: ReportInput): string {
  const cells = (tag: string, row: string[]) =>
    `<tr>${row.map((cell) => `<${tag}>${escapeHtml(cell)}</${tag}>`).join("")}</tr>`;
  const lists = sections(input)
    .map(
      ({ title, items }) =>
        `<h2>${title}</h2>\n<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`,
    )
    .join("\n");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ImageHardener morning report</title>
<style>
body { font: 16px/1.5 system-ui, sans-serif; max-width: 72rem; margin: 2rem auto; padding: 0 1rem; color: #1c2430; }
.table { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; }
th, td { border-bottom: 1px solid #d5dbe3; padding: .5rem; text-align: left; vertical-align: top; }
</style>
</head>
<body>
<h1>ImageHardener morning report</h1>
<p>Commit <code>${escapeHtml(input.commitSha)}</code>, run ${input.cycle}</p>
<h2>Services</h2>
<div class="table"><table>
<thead>${cells("th", COLUMNS)}</thead>
<tbody>${rows(input.results)
    .map((row) => cells("td", row))
    .join("\n")}</tbody>
</table></div>
${lists}
</body>
</html>
`;
}

/** Writes the morning handover, including everything that went wrong. */
export class ReporterAgent {
  constructor(
    private readonly runsDir: string,
    private readonly logger: Logger,
  ) {}

  write(input: ReportInput): ShiftSummary {
    fs.writeFileSync(
      path.join(this.runsDir, "report.md"),
      renderMarkdown(input),
    );
    fs.writeFileSync(
      path.join(this.runsDir, "report.html"),
      renderHtml(input),
    );
    const summary = buildSummary(input.results, input.sonar, input.sweeps);
    this.logger.info("Morning report written", { ...summary });
    return summary;
  }
}
