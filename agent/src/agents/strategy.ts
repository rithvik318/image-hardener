const NODE_STRATEGIES = [
  "distroless_nonroot",
  "multi_stage_slim_nonroot",
  "alpine_nonroot",
] as const;
const DEFAULT_STRATEGIES = [
  "multi_stage_slim_nonroot",
  "alpine_nonroot",
  "distroless_nonroot",
] as const;

/**
 * The next strategy to try, skipping the ones Omega memory says already failed
 * for this service. Undefined once every strategy has been tried.
 */
export function chooseStrategy(
  service: { name: string; runtime: string },
  alreadyFailed: readonly string[],
): string | undefined {
  // The trap service needs system tools that distroless images don't have.
  const isPlainNode =
    service.runtime === "node" && !service.name.includes("trap");
  const candidates = isPlainNode ? NODE_STRATEGIES : DEFAULT_STRATEGIES;
  return candidates.find((strategy) => !alreadyFailed.includes(strategy));
}
