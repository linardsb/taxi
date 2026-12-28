import { Body, Controller, Get, Inject, Put } from '@nestjs/common';
import {
  platformConfigUpdateSchema,
  type JwtClaims,
  type PlatformConfig,
  type PlatformConfigUpdate,
} from '@taxi/shared';
import { APP_ENV, type Env } from '../../common/config/env.schema';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentUser, Roles } from '../auth';
import { PlatformConfigService } from './platform-config.service';

/**
 * The admin's platform settings (#20). Single-city pilot: the city is the
 * deployment's, never the caller's. No `@StaffAccess`: the row holds no
 * personal data.
 */
@Controller('admin/platform-config')
export class PlatformConfigController {
  constructor(
    private readonly config: PlatformConfigService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  @Get()
  @Roles('admin')
  read(): Promise<PlatformConfig> {
    return this.config.forCity(this.env.DEFAULT_CITY_ID);
  }

  @Put()
  @Roles('admin')
  update(
    @CurrentUser() user: JwtClaims,
    @Body(new ZodValidationPipe(platformConfigUpdateSchema))
    body: PlatformConfigUpdate,
  ): Promise<PlatformConfig> {
    return this.config.update(this.env.DEFAULT_CITY_ID, user.sub, body);
  }
}
