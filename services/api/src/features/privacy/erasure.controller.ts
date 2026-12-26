import { Controller, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { Roles } from '../auth';
import { ErasureService, type ErasureResult } from './erasure.service';

/** Validates `:id` so a non-UUID is a 400, not a Postgres "invalid input syntax" 500. */
const riderIdSchema = z.string().uuid();

/**
 * A rider's erasure (#320). Admin only; run through `scripts/erase-rider.ts`
 * (runbook §6.4) until an admin screen exists.
 */
@Controller('admin/riders')
export class ErasureController {
  constructor(private readonly erasure: ErasureService) {}

  @Post(':id/erasure')
  @Roles('admin')
  erase(
    @Param('id', new ZodValidationPipe(riderIdSchema)) id: string,
  ): Promise<ErasureResult> {
    return this.erasure.erase(id);
  }
}
