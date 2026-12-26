import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ErasureController } from './erasure.controller';
import { ErasureService } from './erasure.service';
import { StaffAccessInterceptor } from './staff-access.interceptor';
import { StaffAccessLogRepository } from './staff-access-log.repository';
import { StaffAccessLogSweeper } from './staff-access-log.sweeper';

/**
 * Staff access log (#320, K11): its writer, its purge, and the global
 * interceptor. Rider erasure (#320, GDPR art. 17): the admin endpoint.
 */
@Module({
  controllers: [ErasureController],
  providers: [
    ErasureService,
    StaffAccessLogRepository,
    StaffAccessLogSweeper,
    { provide: APP_INTERCEPTOR, useClass: StaffAccessInterceptor },
  ],
})
export class PrivacyModule {}
