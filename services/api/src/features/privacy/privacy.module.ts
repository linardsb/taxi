import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { StaffAccessInterceptor } from './staff-access.interceptor';
import { StaffAccessLogRepository } from './staff-access-log.repository';
import { StaffAccessLogSweeper } from './staff-access-log.sweeper';

/** Staff access log (#320, K11): its writer, its purge, and the global interceptor. */
@Module({
  providers: [
    StaffAccessLogRepository,
    StaffAccessLogSweeper,
    { provide: APP_INTERCEPTOR, useClass: StaffAccessInterceptor },
  ],
})
export class PrivacyModule {}
