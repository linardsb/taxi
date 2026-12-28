import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import {
  adminVehicleUpdateSchema,
  approvalDecisionBodySchema,
  type AdminPendingVehicle,
  type AdminVehicle,
  type AdminVehicleUpdate,
  type ApprovalDecisionBody,
  type JwtClaims,
} from '@taxi/shared';
import { z } from 'zod';
import { ZodValidationPipe } from '../../../common/zod-validation.pipe';
import { CurrentUser, Roles } from '../../auth';
import { StaffAccess } from '../../privacy';
import { AdminDriversService } from './admin-drivers.service';

const vehicleIdSchema = z.string().uuid();

/** Any driver's car, for the admin (#20) — the only writer of `category`. */
@Controller('admin/vehicles')
export class AdminVehiclesController {
  constructor(private readonly admin: AdminDriversService) {}

  /** The cars waiting for a decision (#391); a staff read, it names drivers. */
  @Get('pending')
  @Roles('admin')
  @StaffAccess()
  pending(): Promise<AdminPendingVehicle[]> {
    return this.admin.pendingVehicles();
  }

  @Patch(':id')
  @Roles('admin')
  update(
    @Param('id', new ZodValidationPipe(vehicleIdSchema)) id: string,
    @Body(new ZodValidationPipe(adminVehicleUpdateSchema))
    body: AdminVehicleUpdate,
  ): Promise<AdminVehicle> {
    return this.admin.updateVehicle(id, body);
  }

  /** Approve or reject, with a reason (#323). */
  @Put(':id/approval')
  @Roles('admin')
  setApproval(
    @CurrentUser() user: JwtClaims,
    @Param('id', new ZodValidationPipe(vehicleIdSchema)) id: string,
    @Body(new ZodValidationPipe(approvalDecisionBodySchema))
    body: ApprovalDecisionBody,
  ): Promise<AdminVehicle> {
    return this.admin.setVehicleApproval(user.sub, id, body);
  }

  /** Retire, never delete (#316). */
  @Post(':id/retire')
  @Roles('admin')
  @HttpCode(204)
  retire(
    @Param('id', new ZodValidationPipe(vehicleIdSchema)) id: string,
  ): Promise<void> {
    return this.admin.retireVehicle(id);
  }
}
