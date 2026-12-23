import { memoryStore } from '../memory.js';
import { logger } from '../logger.js';

export type HardeningStrategy =
  | 'multi_stage_slim_nonroot'
  | 'distroless_nonroot'
  | 'alpine_nonroot'
  | 'sha_pin_upgrade'
  | 'skip_quarantined';

export class Planner {
  public determineStrategy(serviceName: string, commitSha: string, runtime: string, hasFailedPreviously: boolean): HardeningStrategy {
    if (memoryStore.hasFailedBefore(commitSha, 'quarantine') || hasFailedPreviously) {
      logger.warn('Service has prior failures or quarantine record, skipping or using fallback', { serviceName, commitSha });
      return 'skip_quarantined';
    }

    if (serviceName.includes('media') || serviceName.includes('trap')) {
      return runtime === 'python' ? 'alpine_nonroot' : 'multi_stage_slim_nonroot';
    }

    if (runtime === 'node') {
      return 'distroless_nonroot';
    }

    return 'multi_stage_slim_nonroot';
  }
}

export const planner = new Planner();
