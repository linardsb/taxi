import { Module } from '@nestjs/common';
import { PlatformConfigController } from './platform-config.controller';
import { PlatformConfigRepository } from './platform-config.repository';
import { PlatformConfigService } from './platform-config.service';

/** Deliberately not `@Global()` — consumers declare the dependency. */
@Module({
  controllers: [PlatformConfigController],
  providers: [PlatformConfigService, PlatformConfigRepository],
  exports: [PlatformConfigService],
})
export class PlatformConfigModule {}
