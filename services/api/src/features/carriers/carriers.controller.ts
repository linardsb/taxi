import { Body, Controller, Get, Param, Patch, Post, Put } from '@nestjs/common';
import {
  approvalDecisionBodySchema,
  carrierCreateSchema,
  carrierUpdateSchema,
  type ApprovalDecisionBody,
  type Carrier,
  type CarrierCreate,
  type CarrierUpdate,
  type JwtClaims,
} from '@taxi/shared';
import { z } from 'zod';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { CurrentUser, Roles } from '../auth';
import { CarriersService } from './carriers.service';

/** Validates `:id` so a non-UUID is a 400, not a Postgres "invalid input syntax" 500. */
const carrierIdSchema = z.string().uuid();

/**
 * Carrier records (#319). `@Roles('admin')` per handler: a dispatcher has
 * every other console route, and none of these. Only `PUT :id/approval`
 * changes a carrier's status, recording the decision with it; none deletes one.
 */
@Controller('admin/carriers')
export class CarriersController {
  constructor(private readonly carriers: CarriersService) {}

  @Post()
  @Roles('admin')
  create(
    @Body(new ZodValidationPipe(carrierCreateSchema)) body: CarrierCreate,
  ): Promise<Carrier> {
    return this.carriers.create(body);
  }

  @Get()
  @Roles('admin')
  list(): Promise<Carrier[]> {
    return this.carriers.list();
  }

  @Get(':id')
  @Roles('admin')
  detail(
    @Param('id', new ZodValidationPipe(carrierIdSchema)) id: string,
  ): Promise<Carrier> {
    return this.carriers.detail(id);
  }

  @Patch(':id')
  @Roles('admin')
  update(
    @Param('id', new ZodValidationPipe(carrierIdSchema)) id: string,
    @Body(new ZodValidationPipe(carrierUpdateSchema)) body: CarrierUpdate,
  ): Promise<Carrier> {
    return this.carriers.update(id, body);
  }

  /** The deciding user is the token's, never the body's. */
  @Put(':id/approval')
  @Roles('admin')
  decide(
    @CurrentUser() user: JwtClaims,
    @Param('id', new ZodValidationPipe(carrierIdSchema)) id: string,
    @Body(new ZodValidationPipe(approvalDecisionBodySchema))
    body: ApprovalDecisionBody,
  ): Promise<Carrier> {
    return this.carriers.decide(user.sub, id, body);
  }
}
