import { Injectable, Logger } from '@nestjs/common';
import {
  platformConfigUpdateSchema,
  type PlatformConfig,
  type PlatformConfigUpdate,
} from '@taxi/shared';
import { maskPhone } from '../auth';
import { PlatformConfigRepository } from './platform-config.repository';

/**
 * The slice's public API. Thin on purpose: it exists so dispatch
 * (`offerTimeoutSeconds`, `defaultDispatchMode`, `unclaimedAlertSeconds`,
 * `noDriverFoundSeconds`) and the other readers depend on a service rather than a repository, and so a
 * cache can be added in ONE place later.
 *
 * Do not add that cache now — a per-request read of a single-row table in a
 * ≤10-driver pilot is not the bottleneck, and a stale commission is a money bug.
 */
@Injectable()
export class PlatformConfigService {
  private readonly logger = new Logger(PlatformConfigService.name);

  constructor(private readonly repository: PlatformConfigRepository) {}

  forCity(cityId: string): Promise<PlatformConfig> {
    return this.repository.forCity(cityId);
  }

  /**
   * Replaces the admin's settings (#20); in force at the next `forCity`. Two
   * admins saving at once: the last save wins.
   */
  async update(
    cityId: string,
    actorId: string,
    patch: PlatformConfigUpdate,
  ): Promise<PlatformConfig> {
    const before = await this.repository.forCity(cityId);
    const after = await this.repository.update(cityId, patch);
    this.logger.log({
      event: 'admin.platform_config.updated',
      cityId,
      actorId,
      changed: changedFields(before, after),
      at: new Date().toISOString(),
    });
    return after;
  }
}

/** Each setting that differs, as `{ from, to }`; a phone is masked, as in every log. */
function changedFields(before: PlatformConfig, after: PlatformConfig) {
  const shown = (config: PlatformConfig, field: keyof PlatformConfigUpdate) =>
    field === 'dispatchPhone' ? maskPhone(config[field]) : config[field];
  return Object.fromEntries(
    platformConfigUpdateSchema
      .keyof()
      .options.filter((field) => before[field] !== after[field])
      .map((field) => [
        field,
        { from: shown(before, field), to: shown(after, field) },
      ]),
  );
}
